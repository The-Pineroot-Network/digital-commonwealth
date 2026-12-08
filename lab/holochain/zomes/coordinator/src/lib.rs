use std::collections::HashSet;

use commonwealth_hello_integrity::{EntryTypes, Greeting, LinkTypes};
use hdk::prelude::*;

const GREETINGS_ANCHOR: &str = "commonwealth.greetings";

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct GreetingView {
    pub action_hash: ActionHash,
    pub author: AgentPubKey,
    pub greeting: Greeting,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SetupCapGrantsResult {
    pub alpha_grant_hash: ActionHash,
    pub alpha_secret: CapSecret,
    pub control_grant_hash: ActionHash,
    pub control_secret: CapSecret,
}

fn greetings_anchor_hash() -> ExternResult<EntryHash> {
    Path::from(GREETINGS_ANCHOR).path_entry_hash()
}

fn create_greeting_inner(greeting: Greeting) -> ExternResult<ActionHash> {
    let action_hash = create_entry(&EntryTypes::Greeting(greeting))?;
    let anchor = greetings_anchor_hash()?;
    create_link(anchor, action_hash.clone(), LinkTypes::AllGreetings, ())?;
    Ok(action_hash)
}

fn get_greeting_inner(action_hash: ActionHash) -> ExternResult<Option<GreetingView>> {
    let Some(record) = get(action_hash.clone(), GetOptions::network())? else {
        return Ok(None);
    };
    let author = record.action().author().clone();
    let Some(greeting) = record
        .entry()
        .to_app_option::<Greeting>()
        .map_err(|e| wasm_error!(e))?
    else {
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
    let anchor = greetings_anchor_hash()?;
    let links = get_links(
        LinkQuery::try_new(anchor, LinkTypes::AllGreetings)?,
        GetStrategy::Network,
    )?;
    let mut views = Vec::with_capacity(links.len());
    for link in links {
        if let Some(action_hash) = link.target.into_action_hash() {
            if let Some(view) = get_greeting_inner(action_hash)? {
                views.push(view);
            }
        }
    }
    Ok(views)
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
