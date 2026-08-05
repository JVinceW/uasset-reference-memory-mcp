#![deny(clippy::all)]

use napi::bindgen_prelude::*;
use napi_derive::napi;
use uasset_ref_extractor::{extract_batch, ExtractBatchInput};

pub struct ExtractBatchTask {
    input_json: String,
}

#[napi]
impl Task for ExtractBatchTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        let input: ExtractBatchInput = serde_json::from_str(&self.input_json)
            .map_err(|error| Error::from_reason(format!("invalid extraction input: {error}")))?;
        let output = extract_batch(&input).map_err(Error::from_reason)?;
        serde_json::to_string(&output).map_err(|error| {
            Error::from_reason(format!("could not serialize extraction result: {error}"))
        })
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn extract_batch_json(input_json: String) -> AsyncTask<ExtractBatchTask> {
    AsyncTask::new(ExtractBatchTask { input_json })
}
