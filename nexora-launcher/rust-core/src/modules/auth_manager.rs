use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;

use crate::modules::account_manager::{
    build_local_offline_token, is_local_offline_token, minecraft_offline_uuid,
    validate_minecraft_username, AccountType, AuthenticationStatus, OFFLINE_ONLINE_MODE_WARNING,
};
use crate::modules::core_engine::NexoraError;
use crate::modules::log_manager::{LogLevel, LogManager};

const MSA_DEVICE_CODE_URL: &str =
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const MSA_TOKEN_URL: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const XBL_AUTH_URL: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_AUTH_URL: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";
const MC_AUTH_URL: &str = "https://api.minecraftservices.com/authentication/login_with_xbox";
const MC_ENTITLEMENTS_URL: &str = "https://api.minecraftservices.com/entitlements/mcstore";
const MC_PROFILE_URL: &str = "https://api.minecraftservices.com/minecraft/profile";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AuthMode {
    Microsoft,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCodeChallenge {
    pub user_code: String,
    pub device_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
    pub message: String,
}

/// Verified official Microsoft -> Xbox -> XSTS -> Minecraft Services session.
/// Never constructed for Offline accounts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MinecraftSession {
    pub uuid: String,
    pub username: String,
    pub access_token: String,
    pub account_type: AccountType,
    pub authentication_status: AuthenticationStatus,
    pub has_official_entitlement: bool,
}

/// Local-only identity generated for Offline accounts.
/// Explicitly non-Microsoft; must never be sent to Microsoft, Xbox, XSTS, or Minecraft Services.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfflineAuthIdentity {
    pub uuid: String,
    pub username: String,
    pub account_type: AccountType,
    pub local_access_token: String,
    pub authentication_status: AuthenticationStatus,
    pub is_official: bool,
    pub has_official_entitlement: bool,
    pub can_access_online_mode_servers: bool,
    pub warning: String,
}

#[derive(Debug, Deserialize)]
struct MsaTokenResponse {
    access_token: String,
}

#[derive(Debug, Deserialize)]
struct XboxDisplayClaims {
    xui: Vec<XboxUserHash>,
}

#[derive(Debug, Deserialize)]
struct XboxUserHash {
    uhs: String,
}

#[derive(Debug, Deserialize)]
struct XboxAuthResponse {
    #[serde(rename = "Token")]
    token: String,
    #[serde(rename = "DisplayClaims")]
    display_claims: XboxDisplayClaims,
}

#[derive(Debug, Deserialize)]
struct McLoginResponse {
    access_token: String,
}

#[derive(Debug, Deserialize)]
struct McEntitlementItem {
    name: String,
}

#[derive(Debug, Deserialize)]
struct McEntitlementsResponse {
    #[serde(default)]
    items: Vec<McEntitlementItem>,
}

#[derive(Debug, Deserialize)]
struct McProfileResponse {
    id: String,
    name: String,
}

/// Hard boundary guard ensuring local offline tokens can never be passed to official Microsoft/Xbox/XSTS/Minecraft endpoints.
pub fn reject_offline_token_for_official_services(token: &str) -> Result<(), NexoraError> {
    if token.trim().is_empty() || is_local_offline_token(token) {
        return Err(NexoraError::Auth(
            "Offline local identity tokens cannot be sent to Microsoft, Xbox Live, XSTS, or Minecraft Services.".into(),
        ));
    }
    Ok(())
}

/// Builds a strictly local offline authentication identity without contacting any external service.
pub fn create_offline_auth_identity(username: &str) -> Result<OfflineAuthIdentity, NexoraError> {
    let valid_name = validate_minecraft_username(username)?;
    let uuid = minecraft_offline_uuid(&valid_name).to_string();
    Ok(OfflineAuthIdentity {
        local_access_token: build_local_offline_token(&uuid),
        uuid,
        username: valid_name,
        account_type: AccountType::Offline,
        authentication_status: AuthenticationStatus::Offline,
        is_official: false,
        has_official_entitlement: false,
        can_access_online_mode_servers: false,
        warning: OFFLINE_ONLINE_MODE_WARNING.into(),
    })
}

pub struct AuthManager {
    client: Client,
    logger: Arc<LogManager>,
}

impl AuthManager {
    pub fn new(logger: Arc<LogManager>) -> Result<Self, NexoraError> {
        let client = Client::builder()
            .https_only(true)
            .user_agent("NexoraLauncher/0.1.0 (Android; Rust)")
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        Ok(Self { client, logger })
    }

    /// Starts Microsoft OAuth2 Device Code authentication using a caller-supplied Azure App Client ID.
    /// No hardcoded credentials or passwords are stored inside Nexora Launcher.
    pub async fn start_device_code_flow(
        &self,
        client_id: &str,
    ) -> Result<DeviceCodeChallenge, NexoraError> {
        if client_id.trim().is_empty() {
            return Err(NexoraError::Auth(
                "Microsoft OAuth Client ID is required (configure NEXORA_MSA_CLIENT_ID)".into(),
            ));
        }

        self.logger.log(
            LogLevel::Info,
            "auth_manager",
            "Requesting Microsoft OAuth2 device code challenge",
        );

        let res = self
            .client
            .post(MSA_DEVICE_CODE_URL)
            .form(&[
                ("client_id", client_id),
                ("scope", "XboxLive.signin offline_access"),
            ])
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;

        if !res.status().is_success() {
            let status = res.status();
            let body = res.text().await.unwrap_or_default();
            return Err(NexoraError::Auth(format!(
                "Device code request failed ({status}): {body}"
            )));
        }

        res.json::<DeviceCodeChallenge>()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))
    }

    /// Completes the Microsoft -> Xbox Live -> XSTS -> Minecraft Services token chain
    /// and verifies official Minecraft Java Edition game ownership entitlement.
    pub async fn exchange_device_code(
        &self,
        client_id: &str,
        device_code: &str,
    ) -> Result<MinecraftSession, NexoraError> {
        if is_local_offline_token(device_code) {
            return Err(NexoraError::Auth(
                "Refusing to send an offline identity to Microsoft token endpoint.".into(),
            ));
        }

        let msa_res = self
            .client
            .post(MSA_TOKEN_URL)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("client_id", client_id),
                ("device_code", device_code),
            ])
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;

        if !msa_res.status().is_success() {
            let body = msa_res.text().await.unwrap_or_default();
            return Err(NexoraError::Auth(format!("MSA token exchange pending/failed: {body}")));
        }
        let msa_token: MsaTokenResponse = msa_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;
        reject_offline_token_for_official_services(&msa_token.access_token)?;

        let xbl_res = self
            .client
            .post(XBL_AUTH_URL)
            .json(&serde_json::json!({
                "Properties": {
                    "AuthMethod": "RPS",
                    "SiteName": "user.auth.xboxlive.com",
                    "RpsTicket": format!("d={}", msa_token.access_token)
                },
                "RelyingParty": "http://auth.xboxlive.com",
                "TokenType": "JWT"
            }))
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !xbl_res.status().is_success() {
            return Err(NexoraError::Auth(format!("Xbox Live auth failed: HTTP {}", xbl_res.status())));
        }
        let xbl: XboxAuthResponse = xbl_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;

        let xsts_res = self
            .client
            .post(XSTS_AUTH_URL)
            .json(&serde_json::json!({
                "Properties": {
                    "SandboxId": "RETAIL",
                    "UserTokens": [xbl.token]
                },
                "RelyingParty": "rp://api.minecraftservices.com/",
                "TokenType": "JWT"
            }))
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !xsts_res.status().is_success() {
            return Err(NexoraError::Auth(format!("XSTS auth failed: HTTP {}", xsts_res.status())));
        }
        let xsts: XboxAuthResponse = xsts_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;
        let user_hash = xsts
            .display_claims
            .xui
            .first()
            .map(|x| x.uhs.clone())
            .ok_or_else(|| NexoraError::Auth("Missing Xbox user hash (uhs)".into()))?;

        let mc_res = self
            .client
            .post(MC_AUTH_URL)
            .json(&serde_json::json!({
                "identityToken": format!("XBL3.0 x={user_hash};{}", xsts.token)
            }))
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !mc_res.status().is_success() {
            return Err(NexoraError::Auth(format!("Minecraft auth failed: HTTP {}", mc_res.status())));
        }
        let mc_login: McLoginResponse = mc_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;
        reject_offline_token_for_official_services(&mc_login.access_token)?;

        // Explicitly verify Minecraft Java Edition entitlement before accepting the Microsoft session.
        let ent_res = self
            .client
            .get(MC_ENTITLEMENTS_URL)
            .bearer_auth(&mc_login.access_token)
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !ent_res.status().is_success() {
            return Err(NexoraError::Auth(
                "Unable to verify Minecraft Java Edition entitlement.".into(),
            ));
        }
        let entitlements: McEntitlementsResponse = ent_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;
        let owns_mc_java = entitlements
            .items
            .iter()
            .any(|item| item.name == "product_minecraft" || item.name == "game_minecraft");
        if !owns_mc_java {
            return Err(NexoraError::Auth(
                "EntitlementMissing: This Microsoft account does not own Minecraft Java Edition.".into(),
            ));
        }

        let profile_res = self
            .client
            .get(MC_PROFILE_URL)
            .bearer_auth(&mc_login.access_token)
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !profile_res.status().is_success() {
            return Err(NexoraError::Auth(
                "Account does not own Minecraft Java Edition or profile is unavailable".into(),
            ));
        }
        let profile: McProfileResponse = profile_res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;

        Ok(MinecraftSession {
            uuid: profile.id,
            username: profile.name,
            access_token: mc_login.access_token,
            account_type: AccountType::Microsoft,
            authentication_status: AuthenticationStatus::Authenticated,
            has_official_entitlement: true,
        })
    }

    /// Guards official Minecraft Services profile calls from ever accepting an offline token.
    pub async fn fetch_official_profile(&self, access_token: &str) -> Result<(String, String), NexoraError> {
        reject_offline_token_for_official_services(access_token)?;
        let res = self
            .client
            .get(MC_PROFILE_URL)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| NexoraError::Network(e.to_string()))?;
        if !res.status().is_success() {
            return Err(NexoraError::Auth(format!(
                "Minecraft profile fetch failed: HTTP {}",
                res.status()
            )));
        }
        let profile: McProfileResponse = res
            .json()
            .await
            .map_err(|e| NexoraError::Parse(e.to_string()))?;
        Ok((profile.id, profile.name))
    }
}
