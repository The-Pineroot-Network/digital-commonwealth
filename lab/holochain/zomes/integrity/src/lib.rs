use hdi::prelude::*;

#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
pub struct Greeting {
    pub run_id: String,
    pub label: String,
    pub message: String,
}

#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    Greeting(Greeting),
}

#[hdk_link_types]
pub enum LinkTypes {
    AllGreetings,
}

#[hdk_extern]
pub fn genesis_self_check(_: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Valid)
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry {
            app_entry: EntryTypes::Greeting(greeting),
            ..
        })
        | FlatOp::CreateRecord(OpRecord::CreateEntry {
            app_entry: EntryTypes::Greeting(greeting),
            ..
        }) => {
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
        _ => Ok(ValidateCallbackResult::Valid),
    }
}
