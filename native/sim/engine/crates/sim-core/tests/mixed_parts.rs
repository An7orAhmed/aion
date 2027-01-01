use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::op::{OpOptions, solve_op};
use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, TranOptions, TranResult};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap()
}

fn circuit(instances: Vec<Value>) -> Circuit {
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  Circuit::build(&netlist, &library(), 300.15).unwrap()
}

fn source(net: &str, volts: f64) -> Value {
  json!({ "name": format!("V_{net}"), "model": "vsource", "nodes": [net, "0"], "params": { "dc": volts } })
}

fn op(instances: Vec<Value>) -> std::collections::HashMap<String, f64> {
  solve_op(circuit(instances), &OpOptions::default()).unwrap().nodes.into_iter().collect()
}

fn tran(instances: Vec<Value>, tstop: f64) -> TranResult {
  solve_tran(circuit(instances), &TranOptions { tstop, ..TranOptions::default() }).unwrap()
}

fn value_at(result: &TranResult, net: &str, time: f64) -> f64 {
  let index = result.times.iter().position(|&at| at >= time).unwrap();
  result.nodes[net][index]
}

fn code(nodes: &std::collections::HashMap<String, f64>) -> u32 {
  (0..4).filter(|bit| nodes[&format!("d{bit}")] > 2.5).map(|bit| 1 << bit).sum()
}

#[test]
fn analog_switch_follows_control() {
  for (kind, control, closed) in [(0, 5.0, true), (0, 0.0, false), (1, 5.0, false), (1, 0.0, true)] {
    let nodes = op(vec![
      source("in", 5.0),
      source("ctl", control),
      json!({ "name": "SW1", "model": "analog_switch", "nodes": ["in", "out", "ctl"], "params": { "type": kind } }),
      json!({ "name": "R1", "model": "resistor", "nodes": ["out", "0"], "params": { "r": "10k" } }),
    ]);
    let expected = if closed { 5.0 * 10e3 / (10e3 + 100.0) } else { 0.0 };
    assert!((nodes["out"] - expected).abs() < 1e-3, "type {kind} ctl {control}: {}", nodes["out"]);
  }
}

#[test]
fn dac_converts_code() {
  for value in [0u32, 5, 10, 15] {
    let mut instances = vec![source("vref", 4.0)];
    instances.extend((0..4).map(|bit| source(&format!("d{bit}"), if value >> bit & 1 == 1 { 5.0 } else { 0.0 })));
    instances.push(json!({ "name": "U1", "model": "dac", "nodes": ["d0", "d1", "d2", "d3", "vref", "out"] }));
    let nodes = op(instances);
    let expected = 4.0 * value as f64 / 16.0;
    assert!((nodes["out"] - expected).abs() < 1e-3, "code {value}: {}", nodes["out"]);
  }
}

#[test]
fn dac_filters_pwm() {
  let result = tran(
    vec![
      source("vref", 5.0),
      json!({ "name": "V_d0", "model": "vsource", "nodes": ["d0", "0"],
        "params": { "wave": 2, "dc": 0, "level": 5, "rise": "10n", "fall": "10n", "width": "25u", "period": "100u", "delay": 0 } }),
      source("d1", 0.0),
      source("d2", 0.0),
      source("d3", 0.0),
      json!({ "name": "U1", "model": "dac", "nodes": ["d0", "d1", "d2", "d3", "vref", "out"], "params": { "type": 1, "tpwm": "200u" } }),
    ],
    3e-3,
  );
  let average = value_at(&result, "out", 2.95e-3);
  assert!((average - 1.25).abs() < 0.2, "{average}");
}

#[test]
fn adc_quantizes_input() {
  for (volts, expected) in [(0.1, 0), (1.3, 5), (2.6, 10), (3.99, 15), (4.5, 15)] {
    let nodes = op(vec![
      source("vin", volts),
      source("vref", 4.0),
      source("clk", 5.0),
      json!({ "name": "U1", "model": "adc", "nodes": ["vin", "vref", "clk", "d0", "d1", "d2", "d3"] }),
    ]);
    assert_eq!(code(&nodes), expected, "{volts} V");
  }
}

#[test]
fn adc_holds_while_clock_low() {
  let result = tran(
    vec![
      json!({ "name": "V_vin", "model": "vsource", "nodes": ["vin", "0"],
        "params": { "wave": 2, "dc": 1.1, "level": 3.1, "rise": "10n", "fall": "10n", "width": "10u", "period": 0, "delay": "10u" } }),
      source("vref", 4.0),
      json!({ "name": "V_clk", "model": "vsource", "nodes": ["clk", "0"],
        "params": { "wave": 2, "dc": 5, "level": 0, "rise": "10n", "fall": "10n", "width": "10u", "period": 0, "delay": "5u" } }),
      json!({ "name": "U1", "model": "adc", "nodes": ["vin", "vref", "clk", "d0", "d1", "d2", "d3"] }),
    ],
    20e-6,
  );
  let word = |time: f64| (0..4).filter(|bit| value_at(&result, &format!("d{bit}"), time) > 2.5).map(|bit| 1 << bit).sum::<u32>();
  assert_eq!(word(4e-6), 4);
  assert_eq!(word(12e-6), 4);
  assert_eq!(word(19e-6), 12);
}
