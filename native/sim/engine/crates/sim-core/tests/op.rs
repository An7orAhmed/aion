use std::fs;
use std::path::PathBuf;

use sim_core::op::{OpOptions, solve_op};
use sim_core::{Circuit, Library, Netlist, OpResult};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap_or_else(|(index, errors)| panic!("{index}: {errors:?}"))
}

fn run(netlist: &str) -> Result<OpResult, String> {
  let netlist: Netlist = serde_json::from_str(netlist).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15)?;
  solve_op(circuit, &OpOptions::default())
}

fn close(got: f64, want: f64) -> bool {
  (got - want).abs() <= 1e-7 * (1.0 + want.abs())
}

#[test]
fn voltage_divider() {
  let result = run(
    r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":10}},
      {"name":"R1","model":"resistor","nodes":["in","mid"],"params":{"r":"1k"}},
      {"name":"R2","model":"resistor","nodes":["mid","gnd"],"params":{"r":"3k"}},
      {"name":"G1","model":"ground","nodes":["gnd"]}
    ]}"#,
  )
  .unwrap();
  assert_eq!(result.iterations, 1);
  assert!(close(result.nodes["in"], 10.0));
  assert!(close(result.nodes["mid"], 7.5));
  assert!(close(result.branches["I(V1)"], -2.5e-3));
  assert!(close(result.currents["R1"][0], 2.5e-3));
  assert!(result.warnings.is_empty());
}

#[test]
fn current_source_drives_resistor() {
  let result = run(
    r#"{"instances":[
      {"name":"I1","model":"isource","nodes":["a","0"],"params":{"dc":"2m"}},
      {"name":"R1","model":"resistor","nodes":["a","0"],"params":{"r":"4k7"}}
    ]}"#,
  )
  .unwrap();
  assert!(close(result.nodes["a"], 9.4));
}

#[test]
fn power_warning() {
  let result = run(
    r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["a","0"],"params":{"dc":10}},
      {"name":"R1","model":"resistor","nodes":["a","0"],"params":{"r":100}}
    ]}"#,
  )
  .unwrap();
  assert_eq!(result.warnings.len(), 1);
  assert_eq!(result.warnings[0].instance, "R1");
  assert!(close(result.warnings[0].value, 1.0));
}

#[test]
fn nonlinear_custom_model() {
  let result = run(
    r#"{"models":["module cube(p, n); inout p, n; electrical p, n; analog I(p, n) <+ pow(V(p, n), 3); endmodule"],
      "instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":2}},
      {"name":"R1","model":"resistor","nodes":["in","x"],"params":{"r":1}},
      {"name":"X1","model":"cube","nodes":["x","0"]}
    ]}"#,
  )
  .unwrap();
  assert!((result.nodes["x"] - 1.0).abs() < 1e-6);
  assert!(result.iterations > 2);
}

#[test]
fn reports_build_errors() {
  let unknown =
    run(r#"{"instances":[{"name":"Q1","model":"thyristor9","nodes":["a","b","c"]}]}"#).unwrap_err();
  assert_eq!(unknown, "Q1: unknown model 'thyristor9'");
  let bad_value = run(
    r#"{"instances":[{"name":"R1","model":"resistor","nodes":["a","0"],"params":{"r":"1kk"}}]}"#,
  )
  .unwrap_err();
  assert_eq!(bad_value, "R1: '1kk' is not a valid value for r");
  let range =
    run(r#"{"instances":[{"name":"R1","model":"resistor","nodes":["a","0"],"params":{"r":-5}}]}"#)
      .unwrap_err();
  assert_eq!(range, "R1: r must be (0, inf)");
  let pins = run(r#"{"instances":[{"name":"R1","model":"resistor","nodes":["a"]}]}"#).unwrap_err();
  assert_eq!(pins, "R1: needs 2 nodes, got 1");
}

#[test]
fn parallel_sources_are_singular() {
  let error = run(
    r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["a","0"],"params":{"dc":1}},
      {"name":"V2","model":"vsource","nodes":["a","0"],"params":{"dc":2}}
    ]}"#,
  )
  .unwrap_err();
  assert!(error.starts_with("Circuit is singular at I(V"), "{error}");
}

#[test]
fn floating_node_uses_gmin() {
  let result = run(
    r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["a","0"],"params":{"dc":1}},
      {"name":"R1","model":"resistor","nodes":["a","b"]}
    ]}"#,
  )
  .unwrap();
  assert!((result.nodes["b"] - 1.0).abs() < 1e-6);
}
