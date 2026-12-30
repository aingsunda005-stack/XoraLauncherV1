use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

use crate::modules::core_engine::NexoraError;

pub const OFFLINE_LOCAL_TOKEN_PREFIX: &str = "local-offline-";
pub const OFFLINE_ONLINE_MODE_WARNING: &str =
    "Offline accounts are local-only profiles, do not hold official Minecraft Java Edition ownership, and cannot join online-mode servers that require Microsoft authentication.";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AccountType {
    Offline,
    Microsoft,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum AuthenticationStatus {
    Offline,
    Authenticated,
    EntitlementMissing,
    SignedOut,
}

/// Local non-Microsoft profile record stored exclusively in `offline_accounts.json`.
/// Never contains Microsoft/Xbox/XSTS/Minecraft Services tokens or passwords.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfflineAccount {
    pub uuid: String,
    pub username: String,
    pub account_type: AccountType,
    pub local_identity_token: String,
    pub authentication_status: AuthenticationStatus,
    pub is_official: bool,
    pub has_official_entitlement: bool,
    pub can_access_online_mode_servers: bool,
    pub warning: String,
    pub created_at: String,
    pub updated_at: String,
}

/// Official Microsoft account metadata record stored exclusively in `microsoft_accounts.json`.
/// Never stores Microsoft account passwords. Tokens are referenced by a Keystore alias only.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MicrosoftAccount {
    pub uuid: String,
    pub username: String,
    pub account_type: AccountType,
    pub authentication_status: AuthenticationStatus,
    pub has_official_entitlement: bool,
    pub can_access_online_mode_servers: bool,
    pub keystore_token_ref: Option<String>,
    pub entitlement_checked_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ActiveAccountSelection {
    uuid: String,
    account_type: AccountType,
}

/// Unified read-only view returned to the Kotlin UI over JNI without mixing storage files or tokens.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherAccountView {
    pub uuid: String,
    pub username: String,
    pub account_type: AccountType,
    pub authentication_status: AuthenticationStatus,
    pub is_official: bool,
    pub has_official_entitlement: bool,
    pub can_access_online_mode_servers: bool,
    pub active: bool,
    pub storage_bucket: &'static str,
    pub warning: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionDecision {
    pub allowed: bool,
    pub account_uuid: String,
    pub account_type: AccountType,
    pub reason: String,
    pub warning: Option<String>,
}

/// Strictly validates a Minecraft Java Edition username:
/// 3 to 16 ASCII characters consisting only of letters (A-Z, a-z), digits (0-9), and underscore (_).
pub fn validate_minecraft_username(username: &str) -> Result<String, NexoraError> {
    let trimmed = username.trim();
    if trimmed.len() < 3 || trimmed.len() > 16 {
        return Err(NexoraError::InvalidInput(
            "Username must be between 3 and 16 characters".into(),
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(NexoraError::InvalidInput(
            "Username may only contain letters (A-Z, a-z), numbers (0-9), and underscores (_)".into(),
        ));
    }
    Ok(trimmed.to_string())
}

/// Computes the exact deterministic version-3 MD5 UUID Minecraft Java Edition uses for offline players.
pub fn minecraft_offline_uuid(username: &str) -> Uuid {
    let mut hasher = Md5::new();
    hasher.update(format!("OfflinePlayer:{username}").as_bytes());
    let mut bytes: [u8; 16] = hasher.finalize().into();
    bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
    Uuid::from_bytes(bytes)
}

pub fn build_local_offline_token(uuid: &str) -> String {
    format!("{OFFLINE_LOCAL_TOKEN_PREFIX}{uuid}")
}

pub fn is_local_offline_token(token: &str) -> bool {
    token.starts_with(OFFLINE_LOCAL_TOKEN_PREFIX)
}

pub struct AccountManager {
    offline_store_path: PathBuf,
    microsoft_store_path: PathBuf,
    active_store_path: PathBuf,
    offline_accounts: RwLock<Vec<OfflineAccount>>,
    microsoft_accounts: RwLock<Vec<MicrosoftAccount>>,
    active: RwLock<Option<ActiveAccountSelection>>,
}

impl AccountManager {
    /// Creates an AccountManager with strictly separated persistence files for Offline and Microsoft accounts.
    pub fn new_separated(
        offline_store_path: PathBuf,
        microsoft_store_path: PathBuf,
        active_store_path: PathBuf,
    ) -> Result<Self, NexoraError> {
        let offline_initial = read_json_vec::<OfflineAccount>(&offline_store_path)
            .into_iter()
            .map(enforce_offline_invariants)
            .collect();

        let microsoft_initial = read_json_vec::<MicrosoftAccount>(&microsoft_store_path);

        let active_initial = if active_store_path.exists() {
            fs::read_to_string(&active_store_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<ActiveAccountSelection>(&raw).ok())
        } else {
            None
        };

        Ok(Self {
            offline_store_path,
            microsoft_store_path,
            active_store_path,
            offline_accounts: RwLock::new(offline_initial),
            microsoft_accounts: RwLock::new(microsoft_initial),
            active: RwLock::new(active_initial),
        })
    }

    /// Backwards-compatible constructor keeping offline and Microsoft stores strictly isolated in the same directory.
    pub fn new(store_path: PathBuf) -> Result<Self, NexoraError> {
        let parent = store_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        Self::new_separated(
            parent.join("offline_accounts.json"),
            parent.join("microsoft_accounts.json"),
            parent.join("active_account.json"),
        )
    }

    pub fn list_offline_accounts(&self) -> Result<Vec<OfflineAccount>, NexoraError> {
        let guard = self
            .offline_accounts
            .read()
            .map_err(|_| NexoraError::Io("Offline account lock poisoned".into()))?;
        Ok(guard.clone())
    }

    pub fn list_microsoft_accounts(&self) -> Result<Vec<MicrosoftAccount>, NexoraError> {
        let guard = self
            .microsoft_accounts
            .read()
            .map_err(|_| NexoraError::Io("Microsoft account lock poisoned".into()))?;
        Ok(guard.clone())
    }

    pub fn list_accounts(&self) -> Result<Vec<LauncherAccountView>, NexoraError> {
        let offline = self.list_offline_accounts()?;
        let microsoft = self.list_microsoft_accounts()?;
        let active_sel = self
            .active
            .read()
            .map_err(|_| NexoraError::Io("Active account lock poisoned".into()))?
            .clone();

        let mut views = Vec::with_capacity(offline.len() + microsoft.len());
        for acc in microsoft {
            let is_active = active_sel
                .as_ref()
                .map(|s| s.uuid == acc.uuid && s.account_type == AccountType::Microsoft)
                .unwrap_or(false);
            views.push(LauncherAccountView {
                uuid: acc.uuid,
                username: acc.username,
                account_type: AccountType::Microsoft,
                authentication_status: acc.authentication_status,
                is_official: acc.has_official_entitlement,
                has_official_entitlement: acc.has_official_entitlement,
                can_access_online_mode_servers: acc.can_access_online_mode_servers
                    && acc.has_official_entitlement,
                active: is_active,
                storage_bucket: "microsoft_accounts.json",
                warning: if acc.has_official_entitlement {
                    None
                } else {
                    Some("This Microsoft account does not hold an active Minecraft Java Edition entitlement.".into())
                },
                created_at: acc.created_at,
                updated_at: acc.updated_at,
            });
        }

        for acc in offline {
            let is_active = active_sel
                .as_ref()
                .map(|s| s.uuid == acc.uuid && s.account_type == AccountType::Offline)
                .unwrap_or(false);
            views.push(LauncherAccountView {
                uuid: acc.uuid,
                username: acc.username,
                account_type: AccountType::Offline,
                authentication_status: AuthenticationStatus::Offline,
                is_official: false,
                has_official_entitlement: false,
                can_access_online_mode_servers: false,
                active: is_active,
                storage_bucket: "offline_accounts.json",
                warning: Some(OFFLINE_ONLINE_MODE_WARNING.into()),
                created_at: acc.created_at,
                updated_at: acc.updated_at,
            });
        }

        Ok(views)
    }

    pub fn get_active_account(&self) -> Result<Option<LauncherAccountView>, NexoraError> {
        Ok(self.list_accounts()?.into_iter().find(|a| a.active))
    }

    /// Creates a new offline local profile without a Microsoft account and selects it as active.
    pub fn add_offline_account(&self, username: &str) -> Result<OfflineAccount, NexoraError> {
        let valid_name = validate_minecraft_username(username)?;
        let uuid = minecraft_offline_uuid(&valid_name).to_string();
        let now = chrono::Utc::now().to_rfc3339();

        let account = enforce_offline_invariants(OfflineAccount {
            uuid: uuid.clone(),
            username: valid_name,
            account_type: AccountType::Offline,
            local_identity_token: build_local_offline_token(&uuid),
            authentication_status: AuthenticationStatus::Offline,
            is_official: false,
            has_official_entitlement: false,
            can_access_online_mode_servers: false,
            warning: OFFLINE_ONLINE_MODE_WARNING.into(),
            created_at: now.clone(),
            updated_at: now,
        });

        {
            let mut guard = self
                .offline_accounts
                .write()
                .map_err(|_| NexoraError::Io("Offline account lock poisoned".into()))?;
            guard.retain(|a| !a.username.eq_ignore_ascii_case(&account.username) && a.uuid != uuid);
            guard.push(account.clone());
            write_json_atomic(&self.offline_store_path, &*guard)?;
        }

        self.set_active_internal(uuid, AccountType::Offline)?;
        Ok(account)
    }

    /// Renames an existing offline account, re-validating username rules and recomputing its deterministic UUID.
    pub fn edit_offline_account(
        &self,
        current_uuid: &str,
        new_username: &str,
    ) -> Result<OfflineAccount, NexoraError> {
        let valid_name = validate_minecraft_username(new_username)?;
        let new_uuid = minecraft_offline_uuid(&valid_name).to_string();
        let now = chrono::Utc::now().to_rfc3339();

        let updated = {
            let mut guard = self
                .offline_accounts
                .write()
                .map_err(|_| NexoraError::Io("Offline account lock poisoned".into()))?;

            let Some(pos) = guard.iter().position(|a| a.uuid == current_uuid) else {
                return Err(NexoraError::NotFound(format!(
                    "Offline account {current_uuid} not found"
                )));
            };

            if guard.iter().enumerate().any(|(idx, a)| {
                idx != pos && (a.uuid == new_uuid || a.username.eq_ignore_ascii_case(&valid_name))
            }) {
                return Err(NexoraError::InvalidInput(format!(
                    "Another offline profile already uses username '{valid_name}'"
                )));
            }

            let created_at = guard[pos].created_at.clone();
            let replacement = enforce_offline_invariants(OfflineAccount {
                uuid: new_uuid.clone(),
                username: valid_name,
                account_type: AccountType::Offline,
                local_identity_token: build_local_offline_token(&new_uuid),
                authentication_status: AuthenticationStatus::Offline,
                is_official: false,
                has_official_entitlement: false,
                can_access_online_mode_servers: false,
                warning: OFFLINE_ONLINE_MODE_WARNING.into(),
                created_at,
                updated_at: now,
            });
            guard[pos] = replacement.clone();
            write_json_atomic(&self.offline_store_path, &*guard)?;
            replacement
        };

        let was_active = self
            .active
            .read()
            .map_err(|_| NexoraError::Io("Active account lock poisoned".into()))?
            .as_ref()
            .map(|s| s.uuid == current_uuid && s.account_type == AccountType::Offline)
            .unwrap_or(false);

        if was_active {
            self.set_active_internal(updated.uuid.clone(), AccountType::Offline)?;
        }

        Ok(updated)
    }

    /// Saves or updates an official Microsoft account metadata record inside `microsoft_accounts.json`.
    /// Rejects local offline tokens outright so tokens can never bleed across storage boundaries.
    pub fn upsert_microsoft_account(
        &self,
        uuid: String,
        username: String,
        has_official_entitlement: bool,
        keystore_token_ref: Option<String>,
    ) -> Result<MicrosoftAccount, NexoraError> {
        if let Some(token_ref) = &keystore_token_ref {
            if is_local_offline_token(token_ref) {
                return Err(NexoraError::Auth(
                    "Refusing to store a local offline identity token inside the Microsoft account vault".into(),
                ));
            }
        }
        if !has_official_entitlement {
            return Err(NexoraError::Auth(
                "Microsoft account does not own Minecraft Java Edition (entitlement missing)".into(),
            ));
        }

        let now = chrono::Utc::now().to_rfc3339();
        let record = {
            let mut guard = self
                .microsoft_accounts
                .write()
                .map_err(|_| NexoraError::Io("Microsoft account lock poisoned".into()))?;
            let existing_created = guard
                .iter()
                .find(|a| a.uuid == uuid)
                .map(|a| a.created_at.clone())
                .unwrap_or_else(|| now.clone());
            let acc = MicrosoftAccount {
                uuid: uuid.clone(),
                username,
                account_type: AccountType::Microsoft,
                authentication_status: AuthenticationStatus::Authenticated,
                has_official_entitlement: true,
                can_access_online_mode_servers: true,
                keystore_token_ref,
                entitlement_checked_at: Some(now.clone()),
                created_at: existing_created,
                updated_at: now,
            };
            guard.retain(|a| a.uuid != uuid);
            guard.push(acc.clone());
            write_json_atomic(&self.microsoft_store_path, &*guard)?;
            acc
        };

        self.set_active_internal(uuid, AccountType::Microsoft)?;
        Ok(record)
    }

    /// Switches the active account without mutating account types or mixing credentials.
    pub fn switch_account(&self, uuid: &str) -> Result<LauncherAccountView, NexoraError> {
        let in_microsoft = self
            .microsoft_accounts
            .read()
            .map_err(|_| NexoraError::Io("Microsoft account lock poisoned".into()))?
            .iter()
            .any(|a| a.uuid == uuid);
        if in_microsoft {
            self.set_active_internal(uuid.to_string(), AccountType::Microsoft)?;
            return self
                .get_active_account()?
                .ok_or_else(|| NexoraError::NotFound(format!("Account {uuid} not found")));
        }

        let in_offline = self
            .offline_accounts
            .read()
            .map_err(|_| NexoraError::Io("Offline account lock poisoned".into()))?
            .iter()
            .any(|a| a.uuid == uuid);
        if in_offline {
            self.set_active_internal(uuid.to_string(), AccountType::Offline)?;
            return self
                .get_active_account()?
                .ok_or_else(|| NexoraError::NotFound(format!("Account {uuid} not found")));
        }

        Err(NexoraError::NotFound(format!("Account {uuid} not found")))
    }

    /// Removes an account from its respective isolated store (`offline_accounts.json` or `microsoft_accounts.json`).
    pub fn remove_account(&self, uuid: &str) -> Result<(), NexoraError> {
        let mut removed = false;
        {
            let mut guard = self
                .offline_accounts
                .write()
                .map_err(|_| NexoraError::Io("Offline account lock poisoned".into()))?;
            let before = guard.len();
            guard.retain(|a| a.uuid != uuid);
            if guard.len() != before {
                write_json_atomic(&self.offline_store_path, &*guard)?;
                removed = true;
            }
        }
        if !removed {
            let mut guard = self
                .microsoft_accounts
                .write()
                .map_err(|_| NexoraError::Io("Microsoft account lock poisoned".into()))?;
            let before = guard.len();
            guard.retain(|a| a.uuid != uuid);
            if guard.len() != before {
                write_json_atomic(&self.microsoft_store_path, &*guard)?;
                removed = true;
            }
        }

        if !removed {
            return Err(NexoraError::NotFound(format!("Account {uuid} not found")));
        }

        let current_matches = self
            .active
            .read()
            .map_err(|_| NexoraError::Io("Active account lock poisoned".into()))?
            .as_ref()
            .map(|s| s.uuid == uuid)
            .unwrap_or(false);

        if current_matches {
            let fallback = self
                .list_microsoft_accounts()?
                .into_iter()
                .next()
                .map(|a| ActiveAccountSelection {
                    uuid: a.uuid,
                    account_type: AccountType::Microsoft,
                })
                .or_else(|| {
                    self.list_offline_accounts()
                        .ok()
                        .and_then(|list| list.into_iter().next())
                        .map(|a| ActiveAccountSelection {
                            uuid: a.uuid,
                            account_type: AccountType::Offline,
                        })
                });
            let mut active_guard = self
                .active
                .write()
                .map_err(|_| NexoraError::Io("Active account lock poisoned".into()))?;
            *active_guard = fallback;
            write_active_selection(&self.active_store_path, active_guard.as_ref())?;
        }

        Ok(())
    }

    /// Blocks launching versions or modes that require official Minecraft Java Edition ownership when using an Offline profile.
    pub fn check_launch_permission(
        &self,
        uuid: &str,
        requires_official_entitlement: bool,
    ) -> Result<PermissionDecision, NexoraError> {
        let Some(account) = self.list_accounts()?.into_iter().find(|a| a.uuid == uuid) else {
            return Err(NexoraError::NotFound(format!("Account {uuid} not found")));
        };

        if requires_official_entitlement && !account.has_official_entitlement {
            return Ok(PermissionDecision {
                allowed: false,
                account_uuid: account.uuid,
                account_type: account.account_type,
                reason: "Blocked: this version or launch mode requires an official Minecraft Java Edition license verified via Microsoft Login.".into(),
                warning: Some(OFFLINE_ONLINE_MODE_WARNING.into()),
            });
        }

        Ok(PermissionDecision {
            allowed: true,
            account_uuid: account.uuid,
            account_type: account.account_type.clone(),
            reason: if account.account_type == AccountType::Offline {
                "Allowed for local offline testing only (no official entitlement granted).".into()
            } else {
                "Allowed with verified Microsoft account entitlement.".into()
            },
            warning: if account.account_type == AccountType::Offline {
                Some(OFFLINE_ONLINE_MODE_WARNING.into())
            } else {
                None
            },
        })
    }

    /// Blocks Offline accounts from accessing online-mode servers that require Microsoft authentication.
    pub fn check_server_access(
        &self,
        uuid: &str,
        server_online_mode: bool,
    ) -> Result<PermissionDecision, NexoraError> {
        let Some(account) = self.list_accounts()?.into_iter().find(|a| a.uuid == uuid) else {
            return Err(NexoraError::NotFound(format!("Account {uuid} not found")));
        };

        if server_online_mode
            && (account.account_type == AccountType::Offline || !account.can_access_online_mode_servers)
        {
            return Ok(PermissionDecision {
                allowed: false,
                account_uuid: account.uuid,
                account_type: account.account_type,
                reason: "Blocked: online-mode servers require an official Minecraft Java Edition account authenticated via Microsoft.".into(),
                warning: Some(OFFLINE_ONLINE_MODE_WARNING.into()),
            });
        }

        Ok(PermissionDecision {
            allowed: true,
            account_uuid: account.uuid,
            account_type: account.account_type.clone(),
            reason: if server_online_mode {
                "Allowed: verified Microsoft account may connect to online-mode servers.".into()
            } else {
                "Allowed: local/offline-mode server connection permitted for testing.".into()
            },
            warning: if account.account_type == AccountType::Offline {
                Some(OFFLINE_ONLINE_MODE_WARNING.into())
            } else {
                None
            },
        })
    }

    fn set_active_internal(
        &self,
        uuid: String,
        account_type: AccountType,
    ) -> Result<(), NexoraError> {
        let mut active_guard = self
            .active
            .write()
            .map_err(|_| NexoraError::Io("Active account lock poisoned".into()))?;
        let sel = ActiveAccountSelection { uuid, account_type };
        write_active_selection(&self.active_store_path, Some(&sel))?;
        *active_guard = Some(sel);
        Ok(())
    }
}

/// Hard-enforces that an OfflineAccount can never carry official flags, entitlement, or a non-local token.
fn enforce_offline_invariants(mut acc: OfflineAccount) -> OfflineAccount {
    acc.account_type = AccountType::Offline;
    acc.authentication_status = AuthenticationStatus::Offline;
    acc.is_official = false;
    acc.has_official_entitlement = false;
    acc.can_access_online_mode_servers = false;
    acc.local_identity_token = build_local_offline_token(&acc.uuid);
    acc.warning = OFFLINE_ONLINE_MODE_WARNING.into();
    acc
}

fn read_json_vec<T: for<'de> Deserialize<'de>>(path: &Path) -> Vec<T> {
    if !path.exists() {
        return Vec::new();
    }
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<T>>(&raw).ok())
        .unwrap_or_default()
}

fn write_active_selection(
    path: &Path,
    selection: Option<&ActiveAccountSelection>,
) -> Result<(), NexoraError> {
    match selection {
        Some(sel) => write_json_atomic(path, sel),
        None => {
            if path.exists() {
                fs::remove_file(path)?;
            }
            Ok(())
        }
    }
}

fn write_json_atomic<T: Serialize + ?Sized>(path: &Path, payload: &T) -> Result<(), NexoraError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(payload)?;
    fs::write(&tmp, json)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_manager(label: &str) -> AccountManager {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("nexora_acc_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        AccountManager::new(dir.join("accounts.json")).unwrap()
    }

    #[test]
    fn offline_username_validation_enforces_minecraft_rules() {
        assert!(validate_minecraft_username("Steve_01").is_ok());
        assert!(validate_minecraft_username("ab").is_err());
        assert!(validate_minecraft_username("abcdefghijklmnopq").is_err());
        assert!(validate_minecraft_username("Bad Name").is_err());
        assert!(validate_minecraft_username("Player!").is_err());
    }

    #[test]
    fn offline_uuid_is_deterministic_v3() {
        let first = minecraft_offline_uuid("NexoraTester");
        let second = minecraft_offline_uuid("NexoraTester");
        let different = minecraft_offline_uuid("OtherPlayer");
        assert_eq!(first, second);
        assert_ne!(first, different);
        assert_eq!(first.get_version_num(), 3);
    }

    #[test]
    fn offline_accounts_crud_and_no_entitlement() {
        let mgr = temp_manager("crud");
        let created = mgr.add_offline_account("BuilderOne").unwrap();
        assert_eq!(created.account_type, AccountType::Offline);
        assert!(!created.is_official);
        assert!(!created.has_official_entitlement);
        assert!(!created.can_access_online_mode_servers);
        assert!(is_local_offline_token(&created.local_identity_token));

        let edited = mgr
            .edit_offline_account(&created.uuid, "BuilderTwo")
            .unwrap();
        assert_eq!(edited.username, "BuilderTwo");
        assert_eq!(edited.uuid, minecraft_offline_uuid("BuilderTwo").to_string());
        assert!(!edited.has_official_entitlement);

        let second = mgr.add_offline_account("LocalDev").unwrap();
        mgr.switch_account(&edited.uuid).unwrap();
        assert_eq!(mgr.get_active_account().unwrap().unwrap().uuid, edited.uuid);

        let launch_blocked = mgr.check_launch_permission(&edited.uuid, true).unwrap();
        assert!(!launch_blocked.allowed);

        let server_blocked = mgr.check_server_access(&edited.uuid, true).unwrap();
        assert!(!server_blocked.allowed);

        let server_offline_ok = mgr.check_server_access(&edited.uuid, false).unwrap();
        assert!(server_offline_ok.allowed);

        mgr.remove_account(&second.uuid).unwrap();
        assert_eq!(mgr.list_offline_accounts().unwrap().len(), 1);
    }

    #[test]
    fn microsoft_and_offline_stores_stay_isolated() {
        let mgr = temp_manager("isolation");
        let offline = mgr.add_offline_account("OfflineUser").unwrap();

        let bad_ms = mgr.upsert_microsoft_account(
            "ms-uuid-1".into(),
            "NoGameUser".into(),
            false,
            Some("valid-ref".into()),
        );
        assert!(bad_ms.is_err());

        let token_mix = mgr.upsert_microsoft_account(
            "ms-uuid-2".into(),
            "MixAttempt".into(),
            true,
            Some(offline.local_identity_token.clone()),
        );
        assert!(token_mix.is_err());

        let ok_ms = mgr
            .upsert_microsoft_account(
                "ms-uuid-valid".into(),
                "OfficialPlayer".into(),
                true,
                Some("keystore://nexora/msa/ms-uuid-valid".into()),
            )
            .unwrap();
        assert_eq!(ok_ms.account_type, AccountType::Microsoft);
        assert!(mgr.check_server_access(&ok_ms.uuid, true).unwrap().allowed);
        assert!(!mgr.check_server_access(&offline.uuid, true).unwrap().allowed);
        assert!(mgr.offline_store_path != mgr.microsoft_store_path);
    }
}
