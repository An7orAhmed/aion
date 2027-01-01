use std::collections::BTreeMap;

use serde::Deserialize;

pub const GROUND_NET: &str = "0";

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum ParamValue {
  Number(f64),
  Text(String),
  List(Vec<ParamValue>),
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct InstanceSpec {
  pub name: String,
  pub model: String,
  pub nodes: Vec<String>,
  #[serde(default)]
  pub params: BTreeMap<String, ParamValue>,
  #[serde(default)]
  pub firmware: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Netlist {
  pub instances: Vec<InstanceSpec>,
  #[serde(default)]
  pub models: Vec<String>,
}
