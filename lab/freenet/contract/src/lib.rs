use std::collections::{BTreeMap, BTreeSet};

use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const MAX_STATE_BYTES: usize = 4 * 1024 * 1024;
const MAX_PAYLOAD_BYTES: usize = 65_536;
const MAX_IDENT_LEN: usize = 64;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GovernanceAction {
    AdmitMember {
        member_pubkey: String,
        member_id: String,
    },
    RevokeMember {
        member_pubkey: String,
    },
    GrantScope {
        member_pubkey: String,
        resource: String,
    },
    RevokeScope {
        member_pubkey: String,
        resource: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SignedGovernanceOp {
    pub seq: u64,
    pub action: GovernanceAction,
    pub signature: String,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MemberOpKind {
    MemberEntry,
    ScopedPublish,
    EncryptedEnvelope,
}

impl MemberOpKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::MemberEntry => "member_entry",
            Self::ScopedPublish => "scoped_publish",
            Self::EncryptedEnvelope => "encrypted_envelope",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SignedMemberOp {
    pub op_seq: u64,
    pub gov_seq: u64,
    pub author_pubkey: String,
    pub kind: MemberOpKind,
    pub resource: String,
    pub payload: String,
    pub signature: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LedgerState {
    #[serde(default)]
    pub governance: BTreeMap<u64, SignedGovernanceOp>,
    #[serde(default)]
    pub ops: BTreeMap<String, SignedMemberOp>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeltaPayload {
    #[serde(default)]
    pub governance: Vec<SignedGovernanceOp>,
    #[serde(default)]
    pub ops: Vec<SignedMemberOp>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LedgerSummary {
    pub gov_max_seq: u64,
    #[serde(default)]
    pub op_ids: BTreeSet<String>,
}

#[derive(Clone, Debug, Default)]
struct EffectiveAuth {
    active_members: BTreeMap<String, String>,
    revoked_members: BTreeSet<String>,
    active_scopes: BTreeSet<(String, String)>,
}

fn err_msg(msg: impl Into<String>) -> ContractError {
    ContractError::InvalidUpdateWithInfo { reason: msg.into() }
}

fn parse_verifying_key_bytes(bytes: &[u8]) -> Result<VerifyingKey, ContractError> {
    if bytes.len() != 32 {
        return Err(ContractError::Other(
            "Parameters must be 32-byte Ed25519 verifying key".to_string(),
        ));
    }
    let mut raw = [0u8; 32];
    raw.copy_from_slice(bytes);
    VerifyingKey::from_bytes(&raw)
        .map_err(|e| ContractError::Other(format!("Invalid Ed25519 verifying key: {e}")))
}

fn decode_hex_fixed<const N: usize>(value: &str, label: &str) -> Result<[u8; N], ContractError> {
    if value.len() != N * 2 || !value.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(err_msg(format!(
            "{label} must be {} lowercase hex characters",
            N * 2
        )));
    }
    let decoded = hex::decode(value).map_err(|e| err_msg(format!("Invalid {label} hex: {e}")))?;
    let mut out = [0u8; N];
    out.copy_from_slice(&decoded);
    Ok(out)
}

fn parse_hex_verifying_key(hex_str: &str, label: &str) -> Result<VerifyingKey, ContractError> {
    let raw = decode_hex_fixed::<32>(hex_str, label)?;
    VerifyingKey::from_bytes(&raw).map_err(|e| err_msg(format!("Invalid {label} key: {e}")))
}

fn parse_hex_signature(hex_str: &str, label: &str) -> Result<Signature, ContractError> {
    let raw = decode_hex_fixed::<64>(hex_str, label)?;
    Ok(Signature::from_bytes(&raw))
}

fn validate_ident(value: &str, label: &str) -> Result<(), ContractError> {
    if value.is_empty() || value.len() > MAX_IDENT_LEN {
        return Err(err_msg(format!(
            "{label} length must be between 1 and {MAX_IDENT_LEN}"
        )));
    }
    if !value
        .bytes()
        .all(|b| matches!(b, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'.' | b':' | b'-'))
    {
        return Err(err_msg(format!("{label} contains disallowed characters")));
    }
    Ok(())
}

pub fn canonical_gov_message(op: &SignedGovernanceOp) -> String {
    match &op.action {
        GovernanceAction::AdmitMember {
            member_pubkey,
            member_id,
        } => format!(
            "CW-HELLO-GOV-V1|seq={}|admit|{}|{}",
            op.seq, member_pubkey, member_id
        ),
        GovernanceAction::RevokeMember { member_pubkey } => {
            format!("CW-HELLO-GOV-V1|seq={}|revoke_member|{}", op.seq, member_pubkey)
        }
        GovernanceAction::GrantScope {
            member_pubkey,
            resource,
        } => format!(
            "CW-HELLO-GOV-V1|seq={}|grant_scope|{}|{}",
            op.seq, member_pubkey, resource
        ),
        GovernanceAction::RevokeScope {
            member_pubkey,
            resource,
        } => format!(
            "CW-HELLO-GOV-V1|seq={}|revoke_scope|{}|{}",
            op.seq, member_pubkey, resource
        ),
    }
}

pub fn canonical_op_message(op: &SignedMemberOp) -> String {
    let mut hasher = Sha256::new();
    hasher.update(op.payload.as_bytes());
    let payload_sha256 = hex::encode(hasher.finalize());
    format!(
        "CW-HELLO-OP-V1|op_seq={}|gov_seq={}|author={}|kind={}|resource={}|payload_sha256={}",
        op.op_seq,
        op.gov_seq,
        op.author_pubkey,
        op.kind.as_str(),
        op.resource,
        payload_sha256
    )
}

pub fn expected_op_id(op: &SignedMemberOp) -> String {
    format!("{}:{:016x}", op.author_pubkey, op.op_seq)
}

fn replay_governance(
    governance: &BTreeMap<u64, SignedGovernanceOp>,
    issuer_vk: &VerifyingKey,
) -> Result<Vec<EffectiveAuth>, ContractError> {
    let mut snapshots = Vec::with_capacity(governance.len() + 1);
    let mut auth = EffectiveAuth::default();
    snapshots.push(auth.clone());

    let mut expected_seq = 1u64;
    for (&map_seq, gov_op) in governance {
        if map_seq != expected_seq || gov_op.seq != expected_seq {
            return Err(err_msg(format!(
                "Governance sequence must be contiguous starting at 1; expected {expected_seq}, got key {map_seq} / op {}",
                gov_op.seq
            )));
        }
        expected_seq = expected_seq
            .checked_add(1)
            .ok_or_else(|| err_msg("Governance sequence overflow"))?;

        let sig = parse_hex_signature(&gov_op.signature, "governance signature")?;
        let msg = canonical_gov_message(gov_op);
        issuer_vk
            .verify_strict(msg.as_bytes(), &sig)
            .map_err(|e| err_msg(format!("Governance op seq {} invalid signature: {e}", gov_op.seq)))?;

        match &gov_op.action {
            GovernanceAction::AdmitMember {
                member_pubkey,
                member_id,
            } => {
                let _ = parse_hex_verifying_key(member_pubkey, "member_pubkey")?;
                validate_ident(member_id, "member_id")?;
                if auth.revoked_members.contains(member_pubkey) {
                    return Err(err_msg("Cannot re-admit a revoked member"));
                }
                if auth.active_members.contains_key(member_pubkey) {
                    return Err(err_msg("Member is already admitted"));
                }
                auth.active_members
                    .insert(member_pubkey.clone(), member_id.clone());
            }
            GovernanceAction::RevokeMember { member_pubkey } => {
                let _ = parse_hex_verifying_key(member_pubkey, "member_pubkey")?;
                if auth.active_members.remove(member_pubkey).is_none() {
                    return Err(err_msg("Cannot revoke unknown or already revoked member"));
                }
                auth.revoked_members.insert(member_pubkey.clone());
                auth.active_scopes
                    .retain(|(member, _)| member != member_pubkey);
            }
            GovernanceAction::GrantScope {
                member_pubkey,
                resource,
            } => {
                let _ = parse_hex_verifying_key(member_pubkey, "member_pubkey")?;
                validate_ident(resource, "resource")?;
                if !auth.active_members.contains_key(member_pubkey)
                    || auth.revoked_members.contains(member_pubkey)
                {
                    return Err(err_msg("Cannot grant scope to non-active member"));
                }
                auth.active_scopes
                    .insert((member_pubkey.clone(), resource.clone()));
            }
            GovernanceAction::RevokeScope {
                member_pubkey,
                resource,
            } => {
                let _ = parse_hex_verifying_key(member_pubkey, "member_pubkey")?;
                validate_ident(resource, "resource")?;
                if !auth
                    .active_scopes
                    .remove(&(member_pubkey.clone(), resource.clone()))
                {
                    return Err(err_msg("Cannot revoke ungranted scope"));
                }
            }
        }
        snapshots.push(auth.clone());
    }
    Ok(snapshots)
}

#[derive(Deserialize)]
struct EnvelopeCheck {
    alg: String,
    ephemeral_x25519: String,
    recipient_x25519: String,
    nonce_hex: String,
    ciphertext_hex: String,
    aad: String,
}

fn validate_member_op(
    op_id: &str,
    op: &SignedMemberOp,
    auth: &EffectiveAuth,
) -> Result<(), ContractError> {
    if op.payload.len() > MAX_PAYLOAD_BYTES {
        return Err(err_msg("Member op payload exceeds maximum size"));
    }
    validate_ident(&op.resource, "resource")?;
    let author_vk = parse_hex_verifying_key(&op.author_pubkey, "author_pubkey")?;
    if op_id != expected_op_id(op) {
        return Err(err_msg("Member op_id does not match author_pubkey and op_seq"));
    }
    let sig = parse_hex_signature(&op.signature, "member signature")?;
    let msg = canonical_op_message(op);
    author_vk
        .verify_strict(msg.as_bytes(), &sig)
        .map_err(|e| err_msg(format!("Member op signature verification failed: {e}")))?;

    if op.revoked_check(auth) {
        return Err(err_msg("Member has been revoked"));
    }
    if !auth.active_members.contains_key(&op.author_pubkey) {
        return Err(err_msg("Author is not an active admitted member"));
    }

    match op.kind {
        MemberOpKind::MemberEntry => {
            if op.resource != "member:entry" {
                return Err(err_msg("MemberEntry must target resource 'member:entry'"));
            }
        }
        MemberOpKind::ScopedPublish => {
            if !auth
                .active_scopes
                .contains(&(op.author_pubkey.clone(), op.resource.clone()))
            {
                return Err(err_msg(format!(
                    "Author lacks active scope grant for {}",
                    op.resource
                )));
            }
        }
        MemberOpKind::EncryptedEnvelope => {
            if !op.resource.starts_with("correspondence:") {
                return Err(err_msg(
                    "EncryptedEnvelope must target a 'correspondence:*' resource",
                ));
            }
            let env: EnvelopeCheck = serde_json::from_str(&op.payload)
                .map_err(|e| err_msg(format!("Invalid encrypted envelope JSON: {e}")))?;
            if env.alg.is_empty() || env.aad.is_empty() {
                return Err(err_msg("Encrypted envelope metadata missing alg or aad"));
            }
            let _ = decode_hex_fixed::<32>(&env.ephemeral_x25519, "ephemeral_x25519")?;
            let _ = decode_hex_fixed::<32>(&env.recipient_x25519, "recipient_x25519")?;
            let _ = decode_hex_fixed::<12>(&env.nonce_hex, "nonce_hex")?;
            if env.ciphertext_hex.len() < 32
                || env.ciphertext_hex.len() % 2 != 0
                || !env
                    .ciphertext_hex
                    .bytes()
                    .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            {
                return Err(err_msg("Encrypted envelope ciphertext_hex is malformed"));
            }
        }
    }
    Ok(())
}

impl SignedMemberOp {
    fn revoked_check(&self, auth: &EffectiveAuth) -> bool {
        auth.revoked_members.contains(&self.author_pubkey)
    }
}

fn decode_ledger(bytes: &[u8]) -> Result<LedgerState, ContractError> {
    if bytes.len() > MAX_STATE_BYTES {
        return Err(ContractError::Other(
            "State exceeds contract size limit".to_string(),
        ));
    }
    if bytes.is_empty() {
        return Ok(LedgerState::default());
    }
    serde_json::from_slice::<LedgerState>(bytes).map_err(|e| ContractError::Deser(e.to_string()))
}

fn validate_full_ledger(
    ledger: &LedgerState,
    issuer_vk: &VerifyingKey,
) -> Result<Vec<EffectiveAuth>, ContractError> {
    let snapshots = replay_governance(&ledger.governance, issuer_vk)?;
    let max_gov_seq = ledger.governance.len() as u64;
    for (op_id, op) in &ledger.ops {
        if op.gov_seq == 0 || op.gov_seq > max_gov_seq {
            return Err(err_msg(format!(
                "Member op {} references out-of-range gov_seq {}",
                op_id, op.gov_seq
            )));
        }
        let auth_at_epoch = &snapshots[op.gov_seq as usize];
        validate_member_op(op_id, op, auth_at_epoch)?;
    }
    Ok(snapshots)
}

pub struct CommonwealthHelloContract;

#[contract]
impl ContractInterface for CommonwealthHelloContract {
    fn validate_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        _related: RelatedContracts<'static>,
    ) -> Result<ValidateResult, ContractError> {
        let issuer_vk = parse_verifying_key_bytes(parameters.as_ref())?;
        let ledger = decode_ledger(state.as_ref())?;
        let _ = validate_full_ledger(&ledger, &issuer_vk)?;
        Ok(ValidateResult::Valid)
    }

    fn update_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> Result<UpdateModification<'static>, ContractError> {
        let issuer_vk = parse_verifying_key_bytes(parameters.as_ref())?;
        let current = decode_ledger(state.as_ref())?;
        let _ = validate_full_ledger(&current, &issuer_vk)?;

        if data.is_empty() {
            return Err(ContractError::InvalidUpdate);
        }

        let mut merged = current.clone();
        let mut new_ops: Vec<(String, SignedMemberOp)> = Vec::new();
        let mut saw_update_item = false;

        for item in data {
            match item {
                UpdateData::State(incoming_bytes) => {
                    saw_update_item = true;
                    if incoming_bytes.is_empty() {
                        continue;
                    }
                    let incoming = decode_ledger(incoming_bytes.as_ref())?;
                    let _ = validate_full_ledger(&incoming, &issuer_vk)?;
                    for (seq, gov_op) in incoming.governance {
                        if let Some(existing) = merged.governance.get(&seq) {
                            if existing != &gov_op {
                                return Err(err_msg(format!(
                                    "Conflicting governance entry at seq {seq}"
                                )));
                            }
                        } else {
                            merged.governance.insert(seq, gov_op);
                        }
                    }
                    for (op_id, op) in incoming.ops {
                        if let Some(existing) = merged.ops.get(&op_id) {
                            if existing != &op {
                                return Err(err_msg(format!("Conflicting member op {op_id}")));
                            }
                        } else {
                            new_ops.push((op_id, op));
                        }
                    }
                }
                UpdateData::Delta(delta_bytes) => {
                    saw_update_item = true;
                    if delta_bytes.is_empty() {
                        continue;
                    }
                    let delta: DeltaPayload = serde_json::from_slice(delta_bytes.as_ref())
                        .map_err(|e| ContractError::Deser(e.to_string()))?;
                    for gov_op in delta.governance {
                        if let Some(existing) = merged.governance.get(&gov_op.seq) {
                            if existing != &gov_op {
                                return Err(err_msg(format!(
                                    "Conflicting governance entry at seq {}",
                                    gov_op.seq
                                )));
                            }
                        } else {
                            merged.governance.insert(gov_op.seq, gov_op);
                        }
                    }
                    for op in delta.ops {
                        let op_id = expected_op_id(&op);
                        if let Some(existing) = merged.ops.get(&op_id) {
                            if existing != &op {
                                return Err(err_msg(format!("Conflicting member op {op_id}")));
                            }
                        } else {
                            new_ops.push((op_id, op));
                        }
                    }
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }

        if !saw_update_item {
            return Err(ContractError::InvalidUpdate);
        }

        let snapshots = replay_governance(&merged.governance, &issuer_vk)?;
        let current_gov_max_seq = current.governance.len() as u64;
        let latest_gov_seq = merged.governance.len() as u64;
        let latest_auth = snapshots
            .last()
            .ok_or_else(|| err_msg("Missing governance snapshot"))?;

        for (op_id, op) in new_ops {
            if latest_gov_seq == 0 || op.gov_seq == 0 || op.gov_seq > latest_gov_seq {
                return Err(err_msg(format!(
                    "New member op {} has invalid gov_seq {}",
                    op_id, op.gov_seq
                )));
            }
            let auth_to_check = if latest_gov_seq == current_gov_max_seq {
                // No governance advance: enforce against current effective auth so
                // backdating gov_seq cannot bypass a revocation.
                latest_auth
            } else if op.gov_seq <= current_gov_max_seq {
                // Governance advanced, but op claims an epoch already present in current state:
                // enforce against current_gov_max_seq to block backdating past prior revocations.
                &snapshots[current_gov_max_seq as usize]
            } else {
                // Replication catch-up across newly synced governance epochs: validate at op.gov_seq.
                &snapshots[op.gov_seq as usize]
            };
            validate_member_op(&op_id, &op, auth_to_check)?;
            merged.ops.insert(op_id, op);
        }

        let encoded =
            serde_json::to_vec(&merged).map_err(|e| ContractError::Other(e.to_string()))?;
        if encoded.len() > MAX_STATE_BYTES {
            return Err(err_msg("Updated state exceeds size limit"));
        }
        Ok(UpdateModification::valid(State::from(encoded)))
    }

    fn summarize_state(
        parameters: Parameters<'static>,
        state: State<'static>,
    ) -> Result<StateSummary<'static>, ContractError> {
        let _ = parse_verifying_key_bytes(parameters.as_ref())?;
        if state.as_ref().is_empty() {
            return Ok(StateSummary::from(Vec::new()));
        }
        let ledger = decode_ledger(state.as_ref())?;
        let summary = LedgerSummary {
            gov_max_seq: ledger.governance.len() as u64,
            op_ids: ledger.ops.keys().cloned().collect(),
        };
        let encoded =
            serde_json::to_vec(&summary).map_err(|e| ContractError::Other(e.to_string()))?;
        Ok(StateSummary::from(encoded))
    }

    fn get_state_delta(
        parameters: Parameters<'static>,
        state: State<'static>,
        summary: StateSummary<'static>,
    ) -> Result<StateDelta<'static>, ContractError> {
        let _ = parse_verifying_key_bytes(parameters.as_ref())?;
        if state.as_ref().is_empty() {
            return Ok(StateDelta::from(Vec::new()));
        }
        let ledger = decode_ledger(state.as_ref())?;
        let remote: LedgerSummary = if summary.as_ref().is_empty() {
            LedgerSummary::default()
        } else {
            serde_json::from_slice(summary.as_ref())
                .map_err(|e| ContractError::Deser(e.to_string()))?
        };

        let governance: Vec<SignedGovernanceOp> = ledger
            .governance
            .into_iter()
            .filter(|(seq, _)| *seq > remote.gov_max_seq)
            .map(|(_, op)| op)
            .collect();
        let ops: Vec<SignedMemberOp> = ledger
            .ops
            .into_iter()
            .filter(|(op_id, _)| !remote.op_ids.contains(op_id))
            .map(|(_, op)| op)
            .collect();

        if governance.is_empty() && ops.is_empty() {
            return Ok(StateDelta::from(Vec::new()));
        }
        let delta = DeltaPayload { governance, ops };
        let encoded =
            serde_json::to_vec(&delta).map_err(|e| ContractError::Other(e.to_string()))?;
        Ok(StateDelta::from(encoded))
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn make_key() -> (SigningKey, String) {
        let sk = SigningKey::from_bytes(&rand::random());
        let pk_hex = hex::encode(sk.verifying_key().to_bytes());
        (sk, pk_hex)
    }

    fn sign_gov(sk: &SigningKey, seq: u64, action: GovernanceAction) -> SignedGovernanceOp {
        let mut op = SignedGovernanceOp {
            seq,
            action,
            signature: String::new(),
        };
        let msg = canonical_gov_message(&op);
        op.signature = hex::encode(sk.sign(msg.as_bytes()).to_bytes());
        op
    }

    fn sign_member(
        sk: &SigningKey,
        op_seq: u64,
        gov_seq: u64,
        kind: MemberOpKind,
        resource: &str,
        payload: &str,
    ) -> SignedMemberOp {
        let mut op = SignedMemberOp {
            op_seq,
            gov_seq,
            author_pubkey: hex::encode(sk.verifying_key().to_bytes()),
            kind,
            resource: resource.to_string(),
            payload: payload.to_string(),
            signature: String::new(),
        };
        let msg = canonical_op_message(&op);
        op.signature = hex::encode(sk.sign(msg.as_bytes()).to_bytes());
        op
    }

    fn apply_delta(
        params: &Parameters<'static>,
        state: State<'static>,
        delta: DeltaPayload,
    ) -> Result<State<'static>, ContractError> {
        let delta_bytes = serde_json::to_vec(&delta).unwrap();
        let res = CommonwealthHelloContract::update_state(
            params.clone(),
            state,
            vec![UpdateData::Delta(StateDelta::from(delta_bytes))],
        )?;
        Ok(res.new_state.unwrap())
    }

    #[test]
    fn membership_scopes_and_revocation_lifecycle() {
        let (issuer_sk, _) = make_key();
        let (alice_sk, alice_pk) = make_key();
        let (rogue_sk, _) = make_key();
        let params = Parameters::from(issuer_sk.verifying_key().to_bytes().to_vec());

        let init_state = State::from(serde_json::to_vec(&LedgerState::default()).unwrap());
        assert_eq!(
            CommonwealthHelloContract::validate_state(
                params.clone(),
                init_state.clone(),
                RelatedContracts::default()
            )
            .unwrap(),
            ValidateResult::Valid
        );

        // Forged governance signature must fail
        let forged_admit = sign_gov(
            &rogue_sk,
            1,
            GovernanceAction::AdmitMember {
                member_pubkey: alice_pk.clone(),
                member_id: "alice".to_string(),
            },
        );
        assert!(apply_delta(
            &params,
            init_state.clone(),
            DeltaPayload {
                governance: vec![forged_admit],
                ops: vec![],
            }
        )
        .is_err());

        // Admit Alice and grant resource:alpha + resource:control
        let s1 = apply_delta(
            &params,
            init_state,
            DeltaPayload {
                governance: vec![
                    sign_gov(
                        &issuer_sk,
                        1,
                        GovernanceAction::AdmitMember {
                            member_pubkey: alice_pk.clone(),
                            member_id: "alice".to_string(),
                        },
                    ),
                    sign_gov(
                        &issuer_sk,
                        2,
                        GovernanceAction::GrantScope {
                            member_pubkey: alice_pk.clone(),
                            resource: "resource:alpha".to_string(),
                        },
                    ),
                    sign_gov(
                        &issuer_sk,
                        3,
                        GovernanceAction::GrantScope {
                            member_pubkey: alice_pk.clone(),
                            resource: "resource:control".to_string(),
                        },
                    ),
                ],
                ops: vec![],
            },
        )
        .unwrap();

        // Alice publishes member entry and authorized resource:alpha
        let s2 = apply_delta(
            &params,
            s1,
            DeltaPayload {
                governance: vec![],
                ops: vec![
                    sign_member(
                        &alice_sk,
                        1,
                        3,
                        MemberOpKind::MemberEntry,
                        "member:entry",
                        "hello member",
                    ),
                    sign_member(
                        &alice_sk,
                        2,
                        3,
                        MemberOpKind::ScopedPublish,
                        "resource:alpha",
                        "alpha payload",
                    ),
                ],
            },
        )
        .unwrap();

        // Out-of-scope resource:beta must fail
        assert!(apply_delta(
            &params,
            s2.clone(),
            DeltaPayload {
                governance: vec![],
                ops: vec![sign_member(
                    &alice_sk,
                    3,
                    3,
                    MemberOpKind::ScopedPublish,
                    "resource:beta",
                    "beta payload",
                )],
            }
        )
        .is_err());

        // Revoke resource:alpha
        let s3 = apply_delta(
            &params,
            s2,
            DeltaPayload {
                governance: vec![sign_gov(
                    &issuer_sk,
                    4,
                    GovernanceAction::RevokeScope {
                        member_pubkey: alice_pk.clone(),
                        resource: "resource:alpha".to_string(),
                    },
                )],
                ops: vec![],
            },
        )
        .unwrap();

        // Retry to resource:alpha (even backdating gov_seq=3) must fail
        assert!(apply_delta(
            &params,
            s3.clone(),
            DeltaPayload {
                governance: vec![],
                ops: vec![sign_member(
                    &alice_sk,
                    4,
                    3,
                    MemberOpKind::ScopedPublish,
                    "resource:alpha",
                    "retry alpha",
                )],
            }
        )
        .is_err());

        // Control resource still accepted
        let s4 = apply_delta(
            &params,
            s3,
            DeltaPayload {
                governance: vec![],
                ops: vec![sign_member(
                    &alice_sk,
                    5,
                    4,
                    MemberOpKind::ScopedPublish,
                    "resource:control",
                    "control payload",
                )],
            },
        )
        .unwrap();

        // Revoke Alice membership
        let s5 = apply_delta(
            &params,
            s4,
            DeltaPayload {
                governance: vec![sign_gov(
                    &issuer_sk,
                    5,
                    GovernanceAction::RevokeMember {
                        member_pubkey: alice_pk,
                    },
                )],
                ops: vec![],
            },
        )
        .unwrap();

        // Full state with historical ops + revocation must still pass validate_state
        assert_eq!(
            CommonwealthHelloContract::validate_state(
                params.clone(),
                s5.clone(),
                RelatedContracts::default()
            )
            .unwrap(),
            ValidateResult::Valid
        );

        // Post-revocation member op or control op must fail
        assert!(apply_delta(
            &params,
            s5.clone(),
            DeltaPayload {
                governance: vec![],
                ops: vec![sign_member(
                    &alice_sk,
                    6,
                    5,
                    MemberOpKind::MemberEntry,
                    "member:entry",
                    "after revocation",
                )],
            }
        )
        .is_err());

        // Self-delta must be empty, and delta from empty summary must reconstruct state
        let summary =
            CommonwealthHelloContract::summarize_state(params.clone(), s5.clone()).unwrap();
        let self_delta =
            CommonwealthHelloContract::get_state_delta(params.clone(), s5.clone(), summary)
                .unwrap();
        assert!(self_delta.as_ref().is_empty());

        let full_delta = CommonwealthHelloContract::get_state_delta(
            params.clone(),
            s5.clone(),
            StateSummary::from(Vec::new()),
        )
        .unwrap();
        let rebuilt = CommonwealthHelloContract::update_state(
            params.clone(),
            State::from(Vec::new()),
            vec![UpdateData::Delta(full_delta)],
        )
        .unwrap()
        .new_state
        .unwrap();
        assert_eq!(rebuilt.as_ref(), s5.as_ref());
    }
}
