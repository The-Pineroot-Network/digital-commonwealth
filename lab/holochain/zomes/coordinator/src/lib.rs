use std::collections::HashSet;

use commonwealth_hello_integrity::{
    BundleManifest, EncryptedMessage, EntryTypes, Greeting, IdentityBinding, IdentityChallenge,
    LinkTypes, MembershipRevocation, RecipientKey,
};
use hdk::prelude::*;

const GREETINGS_ANCHOR: &str = "commonwealth.greetings";
const REVOCATIONS_ANCHOR: &str = "commonwealth.revocations";
const IDENTITY_BINDINGS_ANCHOR: &str = "commonwealth.identity_bindings";
const IDENTITY_CHALLENGES_ANCHOR: &str = "commonwealth.identity_challenges";
const RECIPIENT_KEYS_ANCHOR: &str = "commonwealth.recipient_keys";
const ENCRYPTED_MESSAGES_ANCHOR: &str = "commonwealth.encrypted_messages";
const BUNDLE_MANIFESTS_ANCHOR: &str = "commonwealth.bundle_manifests";

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct GreetingView {
    pub action_hash: ActionHash,
    pub author: AgentPubKey,
    pub greeting: Greeting,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct EntryView<T> {
    pub action_hash: ActionHash,
    pub author: AgentPubKey,
    pub item: T,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SetupCapGrantsResult {
    pub alpha_grant_hash: ActionHash,
    pub alpha_secret: CapSecret,
    pub control_grant_hash: ActionHash,
    pub control_secret: CapSecret,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct VerifySignatureInput {
    pub agent: AgentPubKey,
    pub signature: Signature,
    pub data: Vec<u8>,
}

fn anchor_hash(name: &str) -> ExternResult<EntryHash> {
    Path::from(name).path_entry_hash()
}

fn create_anchored(
    entry: &EntryTypes,
    anchor: &str,
    link_type: LinkTypes,
) -> ExternResult<ActionHash> {
    let action_hash = create_entry(entry)?;
    create_link(anchor_hash(anchor)?, action_hash.clone(), link_type, ())?;
    Ok(action_hash)
}

fn get_typed_entry<T>(action_hash: ActionHash) -> ExternResult<Option<(AgentPubKey, T)>>
where
    T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
{
    let Some(record) = get(action_hash, GetOptions::network())? else {
        return Ok(None);
    };
    let author = record.action().author().clone();
    let Some(item) = record
        .entry()
        .to_app_option::<T>()
        .map_err(|e| wasm_error!(e))?
    else {
        return Ok(None);
    };
    Ok(Some((author, item)))
}

fn list_anchored<T>(anchor: &str, link_type: LinkTypes) -> ExternResult<Vec<EntryView<T>>>
where
    T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
{
    let links = get_links(
        LinkQuery::try_new(anchor_hash(anchor)?, link_type)?,
        GetStrategy::Network,
    )?;
    let mut views = Vec::with_capacity(links.len());
    for link in links {
        if let Some(action_hash) = link.target.into_action_hash() {
            if let Some((author, item)) = get_typed_entry::<T>(action_hash.clone())? {
                views.push(EntryView {
                    action_hash,
                    author,
                    item,
                });
            }
        }
    }
    Ok(views)
}

fn is_agent_revoked_inner(agent: &AgentPubKey) -> ExternResult<bool> {
    let revocations =
        list_anchored::<MembershipRevocation>(REVOCATIONS_ANCHOR, LinkTypes::Revocations)?;
    Ok(revocations
        .iter()
        .any(|view| &view.item.revoked_agent == agent))
}

fn ensure_active_member() -> ExternResult<()> {
    let me = agent_info()?.agent_initial_pubkey;
    if is_agent_revoked_inner(&me)? {
        return Err(wasm_error!(WasmErrorInner::Guest(
            "membership_revoked".to_string()
        )));
    }
    Ok(())
}

fn create_greeting_inner(greeting: Greeting) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::Greeting(greeting),
        GREETINGS_ANCHOR,
        LinkTypes::AllGreetings,
    )
}

fn get_greeting_inner(action_hash: ActionHash) -> ExternResult<Option<GreetingView>> {
    let Some((author, greeting)) = get_typed_entry::<Greeting>(action_hash.clone())? else {
        return Ok(None);
    };
    Ok(Some(GreetingView {
        action_hash,
        author,
        greeting,
    }))
}

#[hdk_extern]
pub fn init(_: ()) -> ExternResult<InitCallbackResult> {
    Ok(InitCallbackResult::Pass)
}

#[hdk_extern]
pub fn create_greeting(greeting: Greeting) -> ExternResult<ActionHash> {
    create_greeting_inner(greeting)
}

#[hdk_extern]
pub fn get_greeting(action_hash: ActionHash) -> ExternResult<Option<GreetingView>> {
    get_greeting_inner(action_hash)
}

#[hdk_extern]
pub fn list_greetings(_: ()) -> ExternResult<Vec<GreetingView>> {
    let views = list_anchored::<Greeting>(GREETINGS_ANCHOR, LinkTypes::AllGreetings)?;
    Ok(views
        .into_iter()
        .map(|v| GreetingView {
            action_hash: v.action_hash,
            author: v.author,
            greeting: v.item,
        })
        .collect())
}

#[hdk_extern]
pub fn setup_cap_grants(_: ()) -> ExternResult<SetupCapGrantsResult> {
    let this_zome = zome_info()?.name;

    let alpha_secret = CapSecret::try_from_random()?;
    let mut alpha_fns = HashSet::new();
    alpha_fns.insert((this_zome.clone(), "publish_alpha".into()));
    let alpha_grant_hash = create_cap_grant(CapGrantEntry {
        tag: "alpha-publish".into(),
        constraint: alpha_secret.into(),
        capability: Capability::ZomeCall(ZomeCallGrant {
            functions: GrantedFunctions::Listed(alpha_fns),
        }),
    })?;

    let control_secret = CapSecret::try_from_random()?;
    let mut control_fns = HashSet::new();
    control_fns.insert((this_zome, "read_control".into()));
    let control_grant_hash = create_cap_grant(CapGrantEntry {
        tag: "control-read".into(),
        constraint: control_secret.into(),
        capability: Capability::ZomeCall(ZomeCallGrant {
            functions: GrantedFunctions::Listed(control_fns),
        }),
    })?;

    Ok(SetupCapGrantsResult {
        alpha_grant_hash,
        alpha_secret,
        control_grant_hash,
        control_secret,
    })
}

#[hdk_extern]
pub fn publish_alpha(greeting: Greeting) -> ExternResult<ActionHash> {
    create_greeting_inner(greeting)
}

#[hdk_extern]
pub fn publish_beta(greeting: Greeting) -> ExternResult<ActionHash> {
    create_greeting_inner(greeting)
}

#[hdk_extern]
pub fn read_control(action_hash: ActionHash) -> ExternResult<Option<GreetingView>> {
    get_greeting_inner(action_hash)
}

#[hdk_extern]
pub fn revoke_cap_grant(action_hash: ActionHash) -> ExternResult<ActionHash> {
    delete_cap_grant(action_hash)
}

#[hdk_extern]
pub fn publish_revocation(revocation: MembershipRevocation) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::MembershipRevocation(revocation),
        REVOCATIONS_ANCHOR,
        LinkTypes::Revocations,
    )
}

#[hdk_extern]
pub fn list_revocations(_: ()) -> ExternResult<Vec<EntryView<MembershipRevocation>>> {
    list_anchored::<MembershipRevocation>(REVOCATIONS_ANCHOR, LinkTypes::Revocations)
}

#[hdk_extern]
pub fn is_agent_revoked(agent: AgentPubKey) -> ExternResult<bool> {
    is_agent_revoked_inner(&agent)
}

#[hdk_extern]
pub fn check_membership(_: ()) -> ExternResult<bool> {
    let me = agent_info()?.agent_initial_pubkey;
    Ok(!is_agent_revoked_inner(&me)?)
}

#[hdk_extern]
pub fn sign_identity_challenge(challenge: Vec<u8>) -> ExternResult<Signature> {
    let me = agent_info()?.agent_initial_pubkey;
    sign_raw(me, challenge)
}

#[hdk_extern]
pub fn verify_agent_signature(input: VerifySignatureInput) -> ExternResult<bool> {
    verify_signature_raw(input.agent, input.signature, input.data)
}

#[hdk_extern]
pub fn publish_identity_binding(binding: IdentityBinding) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::IdentityBinding(binding),
        IDENTITY_BINDINGS_ANCHOR,
        LinkTypes::IdentityBindings,
    )
}

#[hdk_extern]
pub fn list_identity_bindings(_: ()) -> ExternResult<Vec<EntryView<IdentityBinding>>> {
    list_anchored::<IdentityBinding>(IDENTITY_BINDINGS_ANCHOR, LinkTypes::IdentityBindings)
}

#[hdk_extern]
pub fn publish_identity_challenge(challenge: IdentityChallenge) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::IdentityChallenge(challenge),
        IDENTITY_CHALLENGES_ANCHOR,
        LinkTypes::IdentityChallenges,
    )
}

#[hdk_extern]
pub fn list_identity_challenges(_: ()) -> ExternResult<Vec<EntryView<IdentityChallenge>>> {
    list_anchored::<IdentityChallenge>(IDENTITY_CHALLENGES_ANCHOR, LinkTypes::IdentityChallenges)
}

#[hdk_extern]
pub fn publish_recipient_key(recipient_key: RecipientKey) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::RecipientKey(recipient_key),
        RECIPIENT_KEYS_ANCHOR,
        LinkTypes::RecipientKeys,
    )
}

#[hdk_extern]
pub fn list_recipient_keys(_: ()) -> ExternResult<Vec<EntryView<RecipientKey>>> {
    list_anchored::<RecipientKey>(RECIPIENT_KEYS_ANCHOR, LinkTypes::RecipientKeys)
}

#[hdk_extern]
pub fn publish_encrypted_message(message: EncryptedMessage) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::EncryptedMessage(message),
        ENCRYPTED_MESSAGES_ANCHOR,
        LinkTypes::EncryptedMessages,
    )
}

#[hdk_extern]
pub fn list_encrypted_messages(_: ()) -> ExternResult<Vec<EntryView<EncryptedMessage>>> {
    list_anchored::<EncryptedMessage>(ENCRYPTED_MESSAGES_ANCHOR, LinkTypes::EncryptedMessages)
}

#[hdk_extern]
pub fn publish_bundle_manifest(manifest: BundleManifest) -> ExternResult<ActionHash> {
    ensure_active_member()?;
    create_anchored(
        &EntryTypes::BundleManifest(manifest),
        BUNDLE_MANIFESTS_ANCHOR,
        LinkTypes::BundleManifests,
    )
}

#[hdk_extern]
pub fn list_bundle_manifests(_: ()) -> ExternResult<Vec<EntryView<BundleManifest>>> {
    list_anchored::<BundleManifest>(BUNDLE_MANIFESTS_ANCHOR, LinkTypes::BundleManifests)
}
