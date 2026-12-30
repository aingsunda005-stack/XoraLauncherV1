use futures_util::StreamExt;
use reqwest::header::{ACCEPT_RANGES, CONTENT_LENGTH, RANGE};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::fs::{self, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::runtime::Handle;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::modules::core_engine::NexoraError;
use crate::modules::log_manager::{LogLevel, LogManager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChecksumAlgorithm {
    Sha1,
    Sha256,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadRequest {
    pub url: String,
    pub destination: String,
    #[serde(default)]
    pub expected_checksum: Option<String>,
    #[serde(default)]
    pub algorithm: Option<ChecksumAlgorithm>,
    #[serde(default = "default_retries")]
    pub max_retries: u32,
    #[serde(default = "default_true")]
    pub use_cache: bool,
}

fn default_retries() -> u32 {
    3
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Paused,
    Verifying,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadTaskSnapshot {
    pub task_id: String,
    pub url: String,
    pub destination: String,
    pub status: DownloadStatus,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub progress_percent: f32,
    pub speed_bytes_per_sec: u64,
    pub supports_resume: bool,
    pub attempts: u32,
    pub cache_hit: bool,
    pub error: Option<String>,
}

struct TaskControl {
    snapshot: DownloadTaskSnapshot,
    request: DownloadRequest,
    cancel_token: CancellationToken,
    pause_requested: bool,
}

pub struct DownloadManager {
    client: Client,
    cache_dir: PathBuf,
    semaphore: Arc<Semaphore>,
    handle: Handle,
    logger: Arc<LogManager>,
    tasks: Arc<Mutex<HashMap<String, TaskControl>>>,
}

impl DownloadManager {
    pub fn new(
        cache_dir: PathBuf,
        max_concurrency: usize,
        handle: Handle,
        logger: Arc<LogManager>,
    ) -> Result<Self, NexoraError> {
        std::fs::create_dir_all(&cache_dir)?;
        let client = Client::builder()
            .https_only(true)
            .user_agent("NexoraLauncher/0.1.0 (Android; Rust)")
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| NexoraError::Network(format!("Failed to build HTTPS client: {e}")))?;

        Ok(Self {
            client,
            cache_dir,
            semaphore: Arc::new(Semaphore::new(max_concurrency.max(1))),
            handle,
            logger,
            tasks: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn enqueue(&self, req: DownloadRequest) -> Result<String, NexoraError> {
        if !req.url.starts_with("https://") {
            return Err(NexoraError::InvalidInput(
                "Only HTTPS URLs are permitted by Nexora download policy".into(),
            ));
        }

        let task_id = Uuid::new_v4().to_string();
        let token = CancellationToken::new();

        let snapshot = DownloadTaskSnapshot {
            task_id: task_id.clone(),
            url: req.url.clone(),
            destination: req.destination.clone(),
            status: DownloadStatus::Queued,
            downloaded_bytes: 0,
            total_bytes: None,
            progress_percent: 0.0,
            speed_bytes_per_sec: 0,
            supports_resume: false,
            attempts: 0,
            cache_hit: false,
            error: None,
        };

        {
            let mut map = self.tasks.lock().expect("download tasks lock poisoned");
            map.insert(
                task_id.clone(),
                TaskControl {
                    snapshot,
                    request: req,
                    cancel_token: token.clone(),
                    pause_requested: false,
                },
            );
        }

        self.spawn_worker(task_id.clone(), token);
        Ok(task_id)
    }

    pub fn pause(&self, task_id: &str) -> Result<(), NexoraError> {
        let mut map = self.tasks.lock().expect("download tasks lock poisoned");
        let task = map
            .get_mut(task_id)
            .ok_or_else(|| NexoraError::NotFound(format!("Task {task_id} not found")))?;
        if matches!(task.snapshot.status, DownloadStatus::Downloading | DownloadStatus::Queued) {
            task.pause_requested = true;
            task.cancel_token.cancel();
            task.snapshot.status = DownloadStatus::Paused;
            task.snapshot.speed_bytes_per_sec = 0;
        }
        Ok(())
    }

    pub fn resume(&self, task_id: &str) -> Result<(), NexoraError> {
        let new_token = CancellationToken::new();
        {
            let mut map = self.tasks.lock().expect("download tasks lock poisoned");
            let task = map
                .get_mut(task_id)
                .ok_or_else(|| NexoraError::NotFound(format!("Task {task_id} not found")))?;
            if task.snapshot.status != DownloadStatus::Paused && task.snapshot.status != DownloadStatus::Failed {
                return Ok(());
            }
            task.pause_requested = false;
            task.cancel_token = new_token.clone();
            task.snapshot.status = DownloadStatus::Queued;
            task.snapshot.error = None;
        }
        self.spawn_worker(task_id.to_string(), new_token);
        Ok(())
    }

    pub fn cancel(&self, task_id: &str) -> Result<(), NexoraError> {
        let part_path = {
            let mut map = self.tasks.lock().expect("download tasks lock poisoned");
            let task = map
                .get_mut(task_id)
                .ok_or_else(|| NexoraError::NotFound(format!("Task {task_id} not found")))?;
            task.pause_requested = false;
            task.cancel_token.cancel();
            task.snapshot.status = DownloadStatus::Cancelled;
            task.snapshot.speed_bytes_per_sec = 0;
            PathBuf::from(format!("{}.part", task.request.destination))
        };
        let _ = std::fs::remove_file(part_path);
        Ok(())
    }

    pub fn cancel_all(&self) {
        if let Ok(mut map) = self.tasks.lock() {
            for task in map.values_mut() {
                if !matches!(task.snapshot.status, DownloadStatus::Completed | DownloadStatus::Cancelled) {
                    task.pause_requested = false;
                    task.cancel_token.cancel();
                    task.snapshot.status = DownloadStatus::Cancelled;
                }
            }
        }
    }

    pub fn snapshot(&self) -> Vec<DownloadTaskSnapshot> {
        let Ok(map) = self.tasks.lock() else {
            return Vec::new();
        };
        map.values().map(|t| t.snapshot.clone()).collect()
    }

    fn spawn_worker(&self, task_id: String, token: CancellationToken) {
        let client = self.client.clone();
        let cache_dir = self.cache_dir.clone();
        let semaphore = self.semaphore.clone();
        let tasks = self.tasks.clone();
        let logger = self.logger.clone();

        self.handle.spawn(async move {
            let Ok(_permit) = semaphore.acquire().await else {
                return;
            };
            if token.is_cancelled() {
                return;
            }

            let req = {
                let Ok(map) = tasks.lock() else { return };
                match map.get(&task_id) {
                    Some(t) => t.request.clone(),
                    None => return,
                }
            };

            let dest = PathBuf::from(&req.destination);
            let part_path = PathBuf::from(format!("{}.part", req.destination));
            if let Some(parent) = dest.parent() {
                if let Err(e) = fs::create_dir_all(parent).await {
                    Self::mark_failed(&tasks, &task_id, e.to_string());
                    return;
                }
            }

            // Cache check using content-addressed checksum file
            if req.use_cache {
                if let (Some(expected), Some(alg)) = (&req.expected_checksum, &req.algorithm) {
                    let cached = cache_dir.join(expected.to_lowercase());
                    if cached.exists() {
                        if verify_file_checksum(&cached, expected, alg).await.is_ok() {
                            if let Ok(bytes) = fs::copy(&cached, &dest).await {
                                if let Ok(mut map) = tasks.lock() {
                                    if let Some(t) = map.get_mut(&task_id) {
                                        t.snapshot.status = DownloadStatus::Completed;
                                        t.snapshot.downloaded_bytes = bytes;
                                        t.snapshot.total_bytes = Some(bytes);
                                        t.snapshot.progress_percent = 100.0;
                                        t.snapshot.cache_hit = true;
                                    }
                                }
                                logger.log(LogLevel::Info, "download_manager", &format!("Cache hit for {dest:?}"));
                                return;
                            }
                        }
                    }
                }
            }

            let mut attempt = 0u32;
            loop {
                attempt += 1;
                {
                    if let Ok(mut map) = tasks.lock() {
                        if let Some(t) = map.get_mut(&task_id) {
                            t.snapshot.attempts = attempt;
                            t.snapshot.status = DownloadStatus::Downloading;
                            t.snapshot.error = None;
                        }
                    }
                }

                match Self::execute_transfer(&client, &req, &dest, &part_path, &cache_dir, &task_id, &tasks, &token).await {
                    Ok(()) => {
                        logger.log(LogLevel::Info, "download_manager", &format!("Completed download: {}", req.url));
                        return;
                    }
                    Err(TransferAbort::Paused) => {
                        logger.log(LogLevel::Info, "download_manager", &format!("Paused download: {}", req.url));
                        return;
                    }
                    Err(TransferAbort::Cancelled) => {
                        logger.log(LogLevel::Info, "download_manager", &format!("Cancelled download: {}", req.url));
                        return;
                    }
                    Err(TransferAbort::Failed(err_msg)) => {
                        if attempt >= req.max_retries.max(1) {
                            logger.log(LogLevel::Error, "download_manager", &format!("Download failed permanently: {err_msg}"));
                            Self::mark_failed(&tasks, &task_id, err_msg);
                            return;
                        }
                        let backoff = Duration::from_millis(500 * (1u64 << attempt.min(5)));
                        logger.log(
                            LogLevel::Warn,
                            "download_manager",
                            &format!("Attempt {attempt} failed ({err_msg}), retrying in {}ms", backoff.as_millis()),
                        );
                        tokio::select! {
                            _ = tokio::time::sleep(backoff) => {},
                            _ = token.cancelled() => {
                                let is_paused = tasks.lock().ok().and_then(|m| m.get(&task_id).map(|t| t.pause_requested)).unwrap_or(false);
                                if !is_paused {
                                    let _ = fs::remove_file(&part_path).await;
                                }
                                return;
                            }
                        }
                    }
                }
            }
        });
    }

    #[allow(clippy::too_many_arguments)]
    async fn execute_transfer(
        client: &Client,
        req: &DownloadRequest,
        dest: &Path,
        part_path: &Path,
        cache_dir: &Path,
        task_id: &str,
        tasks: &Arc<Mutex<HashMap<String, TaskControl>>>,
        token: &CancellationToken,
    ) -> Result<(), TransferAbort> {
        let existing_len = fs::metadata(part_path).await.map(|m| m.len()).unwrap_or(0);

        let mut builder = client.get(&req.url);
        if existing_len > 0 {
            builder = builder.header(RANGE, format!("bytes={existing_len}-"));
        }

        let response = tokio::select! {
            res = builder.send() => res.map_err(|e| TransferAbort::Failed(e.to_string()))?,
            _ = token.cancelled() => return Err(Self::abort_reason(tasks, task_id)),
        };

        let status = response.status();
        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
        if !status.is_success() {
            // If range is not satisfiable (416), discard partial file and retry fresh
            if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
                let _ = fs::remove_file(part_path).await;
            }
            return Err(TransferAbort::Failed(format!("HTTP {status}")));
        }

        let supports_resume = resumed
            || response
                .headers()
                .get(ACCEPT_RANGES)
                .and_then(|v| v.to_str().ok())
                .map(|v| v.eq_ignore_ascii_case("bytes"))
                .unwrap_or(false);

        let content_len = response
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok());

        let total_bytes = content_len.map(|len| if resumed { len + existing_len } else { len });
        let mut downloaded = if resumed { existing_len } else { 0 };

        let mut file = if resumed {
            OpenOptions::new().create(true).append(true).open(part_path).await
        } else {
            OpenOptions::new().create(true).write(true).truncate(true).open(part_path).await
        }
        .map_err(|e| TransferAbort::Failed(e.to_string()))?;

        if let Ok(mut map) = tasks.lock() {
            if let Some(t) = map.get_mut(task_id) {
                t.snapshot.supports_resume = supports_resume;
                t.snapshot.total_bytes = total_bytes;
                t.snapshot.downloaded_bytes = downloaded;
            }
        }

        let mut stream = response.bytes_stream();
        let mut last_tick = Instant::now();
        let mut bytes_since_tick = 0u64;

        loop {
            tokio::select! {
                _ = token.cancelled() => {
                    let _ = file.flush().await;
                    return Err(Self::abort_reason(tasks, task_id));
                }
                chunk = stream.next() => {
                    match chunk {
                        Some(Ok(data)) => {
                            file.write_all(&data).await.map_err(|e| TransferAbort::Failed(e.to_string()))?;
                            let n = data.len() as u64;
                            downloaded += n;
                            bytes_since_tick += n;

                            let elapsed = last_tick.elapsed();
                            if elapsed >= Duration::from_millis(200) {
                                let speed = ((bytes_since_tick as f64) / elapsed.as_secs_f64()) as u64;
                                last_tick = Instant::now();
                                bytes_since_tick = 0;
                                if let Ok(mut map) = tasks.lock() {
                                    if let Some(t) = map.get_mut(task_id) {
                                        t.snapshot.downloaded_bytes = downloaded;
                                        t.snapshot.speed_bytes_per_sec = speed;
                                        if let Some(total) = total_bytes {
                                            t.snapshot.progress_percent = ((downloaded as f64 / total.max(1) as f64) * 100.0).min(100.0) as f32;
                                        }
                                    }
                                }
                            }
                        }
                        Some(Err(e)) => {
                            let _ = file.flush().await;
                            return Err(TransferAbort::Failed(e.to_string()));
                        }
                        None => break,
                    }
                }
            }
        }

        file.flush().await.map_err(|e| TransferAbort::Failed(e.to_string()))?;
        drop(file);

        // Verify checksum before finalizing
        if let (Some(expected), Some(alg)) = (&req.expected_checksum, &req.algorithm) {
            if let Ok(mut map) = tasks.lock() {
                if let Some(t) = map.get_mut(task_id) {
                    t.snapshot.status = DownloadStatus::Verifying;
                    t.snapshot.speed_bytes_per_sec = 0;
                }
            }
            if let Err(e) = verify_file_checksum(part_path, expected, alg).await {
                let _ = fs::remove_file(part_path).await;
                return Err(TransferAbort::Failed(e.to_string()));
            }
            if req.use_cache {
                let cache_entry = cache_dir.join(expected.to_lowercase());
                let _ = fs::copy(part_path, cache_entry).await;
            }
        }

        fs::rename(part_path, dest).await.map_err(|e| TransferAbort::Failed(e.to_string()))?;

        if let Ok(mut map) = tasks.lock() {
            if let Some(t) = map.get_mut(task_id) {
                t.snapshot.status = DownloadStatus::Completed;
                t.snapshot.downloaded_bytes = downloaded;
                t.snapshot.total_bytes = Some(downloaded);
                t.snapshot.progress_percent = 100.0;
                t.snapshot.speed_bytes_per_sec = 0;
            }
        }
        Ok(())
    }

    fn abort_reason(tasks: &Arc<Mutex<HashMap<String, TaskControl>>>, task_id: &str) -> TransferAbort {
        let is_paused = tasks
            .lock()
            .ok()
            .and_then(|m| m.get(task_id).map(|t| t.pause_requested))
            .unwrap_or(false);
        if is_paused {
            TransferAbort::Paused
        } else {
            TransferAbort::Cancelled
        }
    }

    fn mark_failed(tasks: &Arc<Mutex<HashMap<String, TaskControl>>>, task_id: &str, msg: String) {
        if let Ok(mut map) = tasks.lock() {
            if let Some(t) = map.get_mut(task_id) {
                t.snapshot.status = DownloadStatus::Failed;
                t.snapshot.error = Some(msg);
                t.snapshot.speed_bytes_per_sec = 0;
            }
        }
    }
}

enum TransferAbort {
    Paused,
    Cancelled,
    Failed(String),
}

pub async fn verify_file_checksum(
    path: &Path,
    expected_hex: &str,
    algorithm: &ChecksumAlgorithm,
) -> Result<(), NexoraError> {
    let mut file = fs::File::open(path).await?;
    let mut buf = vec![0u8; 64 * 1024];

    let actual = match algorithm {
        ChecksumAlgorithm::Sha1 => {
            let mut hasher = Sha1::new();
            loop {
                let n = file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            hex::encode(hasher.finalize())
        }
        ChecksumAlgorithm::Sha256 => {
            let mut hasher = Sha256::new();
            loop {
                let n = file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            hex::encode(hasher.finalize())
        }
    };

    if !actual.eq_ignore_ascii_case(expected_hex.trim()) {
        return Err(NexoraError::ChecksumMismatch {
            expected: expected_hex.to_lowercase(),
            actual,
        });
    }
    Ok(())
}
