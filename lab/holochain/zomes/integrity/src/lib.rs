use hdi::prelude::*;

#[derive(Serialize, Deserialize, Debug, Clone, SerializedBytes)]
pub struct CharterProperties {
    pub issuer_pubkey: String,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct Greeting {
    pub run_id: String,
    pub label: String,
    pub message: String,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct MembershipRevocation {
    pub revoked_agent: AgentPubKey,
    pub reason: String,
    pub issued_at_secs: u64,
    pub issuer_signature: Vec<u8>,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct IdentityBinding {
    pub member_pubkey: Vec<u8>,
    pub device_agent: AgentPubKey,
    pub sequence: u64,
    pub label: String,
    pub supersedes: Option<ActionHash>,
    pub member_signature: Vec<u8>,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct IdentityChallenge {
    pub member_pubkey: Vec<u8>,
    pub device_agent: AgentPubKey,
    pub run_id: String,
    pub challenge: String,
    pub member_signature: Vec<u8>,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct RecipientKey {
    pub label: String,
    pub x25519_pubkey: Vec<u8>,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct EncryptedMessage {
    pub run_id: String,
    pub recipient_agent: AgentPubKey,
    pub recipient_x25519_pk: Vec<u8>,
    pub ephemeral_x25519_pk: Vec<u8>,
    pub nonce: Vec<u8>,
    pub ciphertext: Vec<u8>,
    pub tag: Vec<u8>,
}

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct BundleManifest {
    pub bundle_name: String,
    pub bundle_sha256: Vec<u8>,
    pub byte_len: u64,
    pub publisher_pubkey: Vec<u8>,
    pub publisher_signature: Vec<u8>,
}

#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    Greeting(Greeting),
    MembershipRevocation(MembershipRevocation),
    IdentityBinding(IdentityBinding),
    IdentityChallenge(IdentityChallenge),
    RecipientKey(RecipientKey),
    EncryptedMessage(EncryptedMessage),
    BundleManifest(BundleManifest),
}

#[hdk_link_types]
pub enum LinkTypes {
    AllGreetings,
    Revocations,
    IdentityBindings,
    IdentityChallenges,
    RecipientKeys,
    EncryptedMessages,
    BundleManifests,
}

fn decode_hex_32(hex_str: &str) -> Result<[u8; 32], String> {
    let raw = hex_str.as_bytes();
    if raw.len() != 64 {
        return Err("issuer_pubkey must be 64 hex characters".to_string());
    }
    let mut out = [0u8; 32];
    for (idx, chunk) in raw.chunks_exact(2).enumerate() {
        let hi = hex_nibble(chunk[0]).ok_or_else(|| "Invalid hex in issuer_pubkey".to_string())?;
        let lo = hex_nibble(chunk[1]).ok_or_else(|| "Invalid hex in issuer_pubkey".to_string())?;
        out[idx] = (hi << 4) | lo;
    }
    if out == [0u8; 32] {
        return Err("issuer_pubkey must not be all zeros".to_string());
    }
    Ok(out)
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn verify_ed25519_raw(pubkey: &[u8], sig: &[u8], message: Vec<u8>) -> ExternResult<bool> {
    if pubkey.len() != 32 || sig.len() != 64 {
        return Ok(false);
    }
    let mut sig_arr = [0u8; 64];
    sig_arr.copy_from_slice(sig);
    let key = AgentPubKey::from_raw_32(pubkey.to_vec());
    verify_signature_raw(key, Signature(sig_arr), message)
}

fn charter_issuer_bytes(info: &DnaInfo) -> Result<[u8; 32], String> {
    let props = CharterProperties::try_from(info.modifiers.properties.clone())
        .map_err(|e| format!("Invalid charter DNA properties: {e}"))?;
    decode_hex_32(&props.issuer_pubkey)
}

fn verify_membrane_proof(
    membrane_proof: Option<&MembraneProof>,
    agent_key: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    let info = dna_info()?;
    let issuer = match charter_issuer_bytes(&info) {
        Ok(pk) => pk,
        Err(reason) => return Ok(ValidateCallbackResult::Invalid(reason)),
    };
    let Some(proof) = membrane_proof else {
        return Ok(ValidateCallbackResult::Invalid(
            "Missing charter membrane_proof".to_string(),
        ));
    };
    let bytes = proof.bytes();
    if bytes.len() < 65 {
        return Ok(ValidateCallbackResult::Invalid(
            "Malformed membrane_proof: too short".to_string(),
        ));
    }
    let (sig, label) = bytes.split_at(64);
    if std::str::from_utf8(label).map(|s| s.is_empty()).unwrap_or(true) {
        return Ok(ValidateCallbackResult::Invalid(
            "Malformed membrane_proof: invalid member label".to_string(),
        ));
    }
    let mut msg = Vec::with_capacity(25 + 39 + 39 + label.len());
    msg.extend_from_slice(b"commonwealth-membrane-v1:");
    msg.extend_from_slice(info.hash.as_ref());
    msg.extend_from_slice(agent_key.as_ref());
    msg.extend_from_slice(label);
    if !verify_ed25519_raw(&issuer, sig, msg)? {
        return Ok(ValidateCallbackResult::Invalid(
            "Invalid charter membrane_proof signature".to_string(),
        ));
    }
    Ok(ValidateCallbackResult::Valid)
}

fn validate_entry(
    app_entry: EntryTypes,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    let info = dna_info()?;
    match app_entry {
        EntryTypes::Greeting(greeting) => {
            if greeting.run_id.is_empty()
                || greeting.label.is_empty()
                || greeting.message.is_empty()
            {
                return Ok(ValidateCallbackResult::Invalid(
                    "Greeting fields must be non-empty".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::MembershipRevocation(revocation) => {
            if revocation.reason.is_empty() {
                return Ok(ValidateCallbackResult::Invalid(
                    "MembershipRevocation reason must be non-empty".to_string(),
                ));
            }
            let issuer = match charter_issuer_bytes(&info) {
                Ok(pk) => pk,
                Err(reason) => return Ok(ValidateCallbackResult::Invalid(reason)),
            };
            let mut msg = Vec::with_capacity(23 + 39 + 39 + 8 + revocation.reason.len());
            msg.extend_from_slice(b"commonwealth-revoke-v1:");
            msg.extend_from_slice(info.hash.as_ref());
            msg.extend_from_slice(revocation.revoked_agent.as_ref());
            msg.extend_from_slice(&revocation.issued_at_secs.to_le_bytes());
            msg.extend_from_slice(revocation.reason.as_bytes());
            if !verify_ed25519_raw(&issuer, &revocation.issuer_signature, msg)? {
                return Ok(ValidateCallbackResult::Invalid(
                    "Invalid charter signature on MembershipRevocation".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::IdentityBinding(binding) => {
            if &binding.device_agent != author {
                return Ok(ValidateCallbackResult::Invalid(
                    "IdentityBinding device_agent must match action author".to_string(),
                ));
            }
            if binding.sequence == 0 || binding.label.is_empty() {
                return Ok(ValidateCallbackResult::Invalid(
                    "IdentityBinding sequence and label must be valid".to_string(),
                ));
            }
            if binding.sequence > 1 && binding.supersedes.is_none() {
                return Ok(ValidateCallbackResult::Invalid(
                    "Rotated IdentityBinding must reference supersedes hash".to_string(),
                ));
            }
            let mut msg = Vec::with_capacity(160 + binding.label.len());
            msg.extend_from_slice(b"commonwealth-identity-v1:");
            msg.extend_from_slice(info.hash.as_ref());
            msg.extend_from_slice(&binding.member_pubkey);
            msg.extend_from_slice(binding.device_agent.as_ref());
            msg.extend_from_slice(&binding.sequence.to_le_bytes());
            match &binding.supersedes {
                Some(prev) => {
                    msg.push(1);
                    msg.extend_from_slice(prev.as_ref());
                }
                None => msg.push(0),
            }
            msg.extend_from_slice(binding.label.as_bytes());
            if !verify_ed25519_raw(&binding.member_pubkey, &binding.member_signature, msg)? {
                return Ok(ValidateCallbackResult::Invalid(
                    "Invalid portable member signature on IdentityBinding".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::IdentityChallenge(challenge) => {
            if &challenge.device_agent != author {
                return Ok(ValidateCallbackResult::Invalid(
                    "IdentityChallenge device_agent must match action author".to_string(),
                ));
            }
            if challenge.run_id.is_empty() || challenge.challenge.is_empty() {
                return Ok(ValidateCallbackResult::Invalid(
                    "IdentityChallenge fields must be non-empty".to_string(),
                ));
            }
            let mut msg =
                Vec::with_capacity(140 + challenge.run_id.len() + challenge.challenge.len());
            msg.extend_from_slice(b"commonwealth-challenge-v1:");
            msg.extend_from_slice(info.hash.as_ref());
            msg.extend_from_slice(&challenge.member_pubkey);
            msg.extend_from_slice(challenge.device_agent.as_ref());
            msg.extend_from_slice(challenge.run_id.as_bytes());
            msg.push(b':');
            msg.extend_from_slice(challenge.challenge.as_bytes());
            if !verify_ed25519_raw(&challenge.member_pubkey, &challenge.member_signature, msg)? {
                return Ok(ValidateCallbackResult::Invalid(
                    "Invalid portable member signature on IdentityChallenge".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::RecipientKey(key) => {
            if key.label.is_empty() || key.x25519_pubkey.len() != 32 {
                return Ok(ValidateCallbackResult::Invalid(
                    "RecipientKey requires non-empty label and 32-byte x25519_pubkey".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::EncryptedMessage(msg) => {
            if msg.run_id.is_empty()
                || msg.recipient_x25519_pk.len() != 32
                || msg.ephemeral_x25519_pk.len() != 32
                || msg.nonce.len() != 12
                || msg.ciphertext.is_empty()
                || msg.tag.len() != 16
            {
                return Ok(ValidateCallbackResult::Invalid(
                    "EncryptedMessage has invalid cryptographic envelope fields".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
        EntryTypes::BundleManifest(manifest) => {
            if manifest.bundle_name.is_empty()
                || manifest.bundle_sha256.len() != 32
                || manifest.byte_len == 0
            {
                return Ok(ValidateCallbackResult::Invalid(
                    "BundleManifest fields must be valid".to_string(),
                ));
            }
            let mut msg = Vec::with_capacity(32 + manifest.bundle_name.len() + 32 + 8);
            msg.extend_from_slice(b"commonwealth-happ-v1:");
            msg.extend_from_slice(manifest.bundle_name.as_bytes());
            msg.push(b':');
            msg.extend_from_slice(&manifest.bundle_sha256);
            msg.extend_from_slice(&manifest.byte_len.to_le_bytes());
            if !verify_ed25519_raw(
                &manifest.publisher_pubkey,
                &manifest.publisher_signature,
                msg,
            )? {
                return Ok(ValidateCallbackResult::Invalid(
                    "Invalid publisher signature on BundleManifest".to_string(),
                ));
            }
            Ok(ValidateCallbackResult::Valid)
        }
    }
}

#[hdk_extern]
pub fn genesis_self_check(data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    verify_membrane_proof(data.membrane_proof.as_ref(), &data.agent_key)
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::AgentActivity(OpActivity::AgentValidationPkg {
            membrane_proof,
            action,
        })
        | FlatOp::CreateRecord(OpRecord::AgentValidationPkg {
            membrane_proof,
            action,
        }) => verify_membrane_proof(membrane_proof.as_ref(), action.author()),
        FlatOp::CreateEntry(OpEntry::CreateEntry { app_entry, action })
        | FlatOp::CreateRecord(OpRecord::CreateEntry { app_entry, action }) => {
            validate_entry(app_entry, action.author())
        }
        _ => Ok(ValidateCallbackResult::Valid),
    }
}
