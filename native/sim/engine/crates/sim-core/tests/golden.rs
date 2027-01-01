use std::fs;
use std::path::PathBuf;

use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, TranOptions};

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

fn fixture(name: &str) -> Vec<(f64, f64)> {
  let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/golden/{name}.csv"));
  fs::read_to_string(path)
    .unwrap()
    .lines()
    .skip(1)
    .map(|line| {
      let mut fields = line
        .split_whitespace()
        .map(|field| field.parse::<f64>().unwrap());
      (fields.next().unwrap(), fields.next().unwrap())
    })
    .collect()
}

fn interpolate(times: &[f64], values: &[f64], time: f64) -> f64 {
  let index = times
    .partition_point(|&sample| sample < time)
    .clamp(1, times.len() - 1);
  let (t0, t1) = (times[index - 1], times[index]);
  let fraction = if t1 > t0 {
    (time - t0) / (t1 - t0)
  } else {
    1.0
  };
  values[index - 1] + fraction * (values[index] - values[index - 1])
}

fn tube_error(times: &[f64], values: &[f64], time: f64, slack: f64, want: f64) -> f64 {
  let samples = [time - slack, time, time + slack].map(|at| interpolate(times, values, at));
  let low = samples.iter().copied().fold(f64::INFINITY, f64::min);
  let high = samples.iter().copied().fold(f64::NEG_INFINITY, f64::max);
  (low - want).max(want - high).max(0.0)
}

fn compare(name: &str, instances: &str, probe: &str, tstop: f64, tstep: f64, tolerance: f64) {
  let netlist: Netlist =
    serde_json::from_str(&format!(r#"{{"instances":[{instances}]}}"#)).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let result = solve_tran(
    circuit,
    &TranOptions {
      tstop,
      tstep,
      ..TranOptions::default()
    },
  )
  .unwrap();
  let series = result
    .nodes
    .get(probe)
    .or_else(|| result.branches.get(probe))
    .unwrap();
  let golden = fixture(name);
  let range = golden
    .iter()
    .map(|(_, value)| value.abs())
    .fold(0.0, f64::max);
  let (worst_time, worst) = golden
    .iter()
    .map(|&(time, want)| {
      (
        time,
        tube_error(&result.times, series, time, tstep, want),
      )
    })
    .fold(
      (0.0, 0.0),
      |best, next| if next.1 > best.1 { next } else { best },
    );
  assert!(
    worst <= tolerance * range,
    "{name}: error {worst} at t = {worst_time}, range {range}"
  );
}

const STEP: &str = r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":2,"dc":0,"level":1,"rise":"1n","fall":"1n","width":10,"period":0}}"#;

#[test]
fn rc_matches_ngspice() {
  let instances = format!(
    r#"{STEP},
    {{"name":"R1","model":"resistor","nodes":["in","out"],"params":{{"r":"1k"}}}},
    {{"name":"C1","model":"capacitor","nodes":["out","0"],"params":{{"c":"1u"}}}}"#
  );
  compare("rc", &instances, "out", 5e-3, 50e-6, 2e-4);
}

#[test]
fn rl_matches_ngspice() {
  let instances = format!(
    r#"{STEP},
    {{"name":"R1","model":"resistor","nodes":["in","mid"],"params":{{"r":"1k"}}}},
    {{"name":"L1","model":"inductor","nodes":["mid","0"],"params":{{"l":"1m"}}}}"#
  );
  compare("rl", &instances, "I(L1)", 5e-6, 50e-9, 1e-3);
}

#[test]
fn rlc_matches_ngspice() {
  let instances = format!(
    r#"{STEP},
    {{"name":"R1","model":"resistor","nodes":["in","a"],"params":{{"r":10}}}},
    {{"name":"L1","model":"inductor","nodes":["a","b"],"params":{{"l":"1m"}}}},
    {{"name":"C1","model":"capacitor","nodes":["b","0"],"params":{{"c":"1u"}}}}"#
  );
  compare("rlc", &instances, "b", 1e-3, 1e-6, 2e-4);
}

#[test]
fn half_wave_rectifier_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":10,"freq":50}},
    {"name":"D1","model":"diode","nodes":["in","out"]},
    {"name":"C1","model":"capacitor","nodes":["out","0"],"params":{"c":"100u"}},
    {"name":"R1","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}}"#;
  compare("halfwave", instances, "out", 60e-3, 100e-6, 2e-3);
}

#[test]
fn diode_clipper_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":5,"freq":"1k"}},
    {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
    {"name":"D1","model":"diode","nodes":["out","hi"]},
    {"name":"V2","model":"vsource","nodes":["hi","0"],"params":{"dc":2}},
    {"name":"D2","model":"diode","nodes":["lo","out"]},
    {"name":"V3","model":"vsource","nodes":["lo","0"],"params":{"dc":-2}}"#;
  compare("clipper", instances, "out", 2e-3, 10e-6, 1e-2);
}

#[test]
fn zener_clipper_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":10,"freq":"1k"}},
    {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
    {"name":"D1","model":"diode","nodes":["0","out"],"params":{"bv":5.1,"ibv":"1m"}}"#;
  compare("zener", instances, "out", 2e-3, 10e-6, 1e-3);
}

#[test]
fn bjt_switch_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":10}},
    {"name":"V2","model":"vsource","nodes":["in","0"],"params":{"wave":2,"dc":0,"level":5,"delay":"10u","rise":"1u","fall":"1u","width":"40u","period":"100u"}},
    {"name":"RB","model":"resistor","nodes":["in","b"],"params":{"r":"10k"}},
    {"name":"RC","model":"resistor","nodes":["vcc","c"],"params":{"r":"1k"}},
    {"name":"Q1","model":"bjt","nodes":["c","b","0"],"params":{"is":"1e-14","bf":100,"br":2,"vaf":80,"cje":"10p","cjc":"5p","tf":"1n","tr":"50n"}}"#;
  compare("bjt", instances, "c", 200e-6, 200e-9, 5e-3);
}

#[test]
fn nmos_inverter_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":5}},
    {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"wave":2,"dc":0,"level":5,"delay":"5u","rise":"1u","fall":"1u","width":"20u","period":"50u"}},
    {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"10k"}},
    {"name":"M1","model":"mosfet","nodes":["d","g","0","0"],"params":{"vto":1,"kp":"2e-5","lambda":0.02,"cgso":"1e-7","cgdo":"1e-7"}}"#;
  compare("nmos", instances, "d", 100e-6, 100e-9, 5e-3);
}

#[test]
fn jfet_amplifier_matches_ngspice() {
  let instances = r#"
    {"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
    {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"wave":1,"dc":-1,"ampl":0.5,"freq":"1k"}},
    {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"5k"}},
    {"name":"J1","model":"jfet","nodes":["d","g","0"],"params":{"vto":-2,"beta":"1m","lambda":0.01}}"#;
  compare("jfet", instances, "d", 2e-3, 10e-6, 1e-3);
}
