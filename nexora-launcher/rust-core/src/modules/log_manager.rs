use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "UPPERCASE")]
pub enum LogLevel {
    Trace,
    Debug,
    Info,
    Warn,
    Error,
}

impl LogLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            LogLevel::Trace => "TRACE",
            LogLevel::Debug => "DEBUG",
            LogLevel::Info => "INFO",
            LogLevel::Warn => "WARN",
            LogLevel::Error => "ERROR",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogEntry {
    pub timestamp: String,
    pub level: LogLevel,
    pub module: String,
    pub message: String,
}

pub struct LogManager {
    log_path: PathBuf,
    capacity: usize,
    buffer: Mutex<VecDeque<LogEntry>>,
    writer: Mutex<File>,
}

impl LogManager {
    pub fn new(log_path: PathBuf, capacity: usize) -> Result<Self, NexoraError> {
        if let Some(parent) = log_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)?;

        Ok(Self {
            log_path,
            capacity: capacity.max(50),
            buffer: Mutex::new(VecDeque::with_capacity(capacity)),
            writer: Mutex::new(file),
        })
    }

    pub fn log(&self, level: LogLevel, module: &str, message: &str) {
        let entry = LogEntry {
            timestamp: Utc::now().to_rfc3339(),
            level,
            module: module.to_string(),
            message: message.to_string(),
        };

        if let Ok(mut buf) = self.buffer.lock() {
            if buf.len() >= self.capacity {
                buf.pop_front();
            }
            buf.push_back(entry.clone());
        }

        if let Ok(mut file) = self.writer.lock() {
            let line = format!(
                "[{}] [{}] [{}] {}\n",
                entry.timestamp,
                entry.level.as_str(),
                entry.module,
                entry.message
            );
            let _ = file.write_all(line.as_bytes());
            let _ = file.flush();
        }

        match level {
            LogLevel::Trace => log::trace!("[{}] {}", module, message),
            LogLevel::Debug => log::debug!("[{}] {}", module, message),
            LogLevel::Info => log::info!("[{}] {}", module, message),
            LogLevel::Warn => log::warn!("[{}] {}", module, message),
            LogLevel::Error => log::error!("[{}] {}", module, message),
        }
    }

    pub fn recent(&self, limit: usize) -> Vec<LogEntry> {
        let Ok(buf) = self.buffer.lock() else {
            return Vec::new();
        };
        let take = limit.min(buf.len());
        buf.iter().rev().take(take).cloned().collect::<Vec<_>>().into_iter().rev().collect()
    }

    pub fn log_file_path(&self) -> &PathBuf {
        &self.log_path
    }
}
