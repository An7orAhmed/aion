use std::fs;
use std::path::PathBuf;

use sim_core::tran::{Transient, solve_tran};
use sim_core::{Circuit, Library, Method, Netlist, TranOptions, TranResult};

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

fn run(netlist: &str, options: TranOptions) -> Result<TranResult, String> {
  let netlist: Netlist = serde_json::from_str(netlist).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15)?;
  solve_tran(circuit, &options)
}

fn options(tstop: f64, method: Method) -> TranOptions {
  TranOptions {
    tstop,
    method,
    ..TranOptions::default()
  }
}

const STEP: &str = r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":2,"dc":0,"level":1,"rise":"1n","width":10,"period":0}}"#;

fn max_error(result: &TranResult, series: &[f64], expected: impl Fn(f64) -> f64, from: f64) -> f64 {
  result
    .times
    .iter()
    .zip(series)
    .filter(|(time, _)| **time >= from)
    .map(|(time, value)| (value - expected(*time)).abs())
    .fold(0.0, f64::max)
}

fn rc(method: Method) -> TranResult {
  let netlist = format!(
    r#"{{"instances":[{STEP},
      {{"name":"R1","model":"resistor","nodes":["in","out"],"params":{{"r":"1k"}}}},
      {{"name":"C1","model":"capacitor","nodes":["out","0"],"params":{{"c":"1u"}}}}]}}"#
  );
  run(&netlist, options(5e-3, method)).unwrap()
}

#[test]
fn rc_step_matches_exponential_for_every_method() {
  for (method, tolerance) in [
    (Method::Trap, 2e-3),
    (Method::Gear2, 2e-3),
    (Method::Euler, 1e-2),
  ] {
    let result = rc(method);
    let error = max_error(
      &result,
      &result.nodes["out"],
      |time| 1.0 - (-(time - 0.5e-9) / 1e-3).exp(),
      1e-8,
    );
    assert!(
      error < tolerance,
      "{method:?}: error {error}, {} points",
      result.times.len()
    );
    assert!(
      result.times.len() < 2000,
      "{method:?}: {} points",
      result.times.len()
    );
    assert_eq!(*result.times.last().unwrap(), 5e-3);
  }
}

#[test]
fn lands_on_pulse_corners() {
  let result = rc(Method::Trap);
  assert!(result.times.contains(&1e-9));
  assert!(result.times.windows(2).all(|pair| pair[1] > pair[0]));
}

#[test]
fn rl_step_matches_exponential() {
  let netlist = format!(
    r#"{{"instances":[{STEP},
      {{"name":"R1","model":"resistor","nodes":["in","mid"],"params":{{"r":"1k"}}}},
      {{"name":"L1","model":"inductor","nodes":["mid","0"],"params":{{"l":"1m"}}}}]}}"#
  );
  let result = run(&netlist, options(5e-6, Method::Trap)).unwrap();
  let error = max_error(
    &result,
    &result.branches["I(L1)"],
    |time| 1e-3 * (1.0 - (-(time - 0.5e-9) / 1e-6).exp()),
    1e-8,
  );
  assert!(error < 2e-6, "error {error}");
}

#[test]
fn rlc_step_rings_like_analytic() {
  let netlist = format!(
    r#"{{"instances":[{STEP},
      {{"name":"R1","model":"resistor","nodes":["in","a"],"params":{{"r":10}}}},
      {{"name":"L1","model":"inductor","nodes":["a","b"],"params":{{"l":"1m"}}}},
      {{"name":"C1","model":"capacitor","nodes":["b","0"],"params":{{"c":"1u"}}}}]}}"#
  );
  let result = run(
    &netlist,
    TranOptions {
      tstep: 1e-6,
      ..options(1e-3, Method::Trap)
    },
  )
  .unwrap();
  let alpha = 10.0 / (2.0 * 1e-3);
  let omega0 = 1.0 / (1e-3_f64 * 1e-6).sqrt();
  let omega = (omega0 * omega0 - alpha * alpha).sqrt();
  let expected = |time: f64| {
    let t = time - 0.5e-9;
    1.0 - (-alpha * t).exp() * ((omega * t).cos() + alpha / omega * (omega * t).sin())
  };
  let error = max_error(&result, &result.nodes["b"], expected, 1e-8);
  assert!(error < 2e-3, "error {error}");
}

#[test]
fn half_wave_rectifier_charges_capacitor() {
  let netlist = r#"{"instances":[
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":10,"freq":"50"}},
    {"name":"D1","model":"diode","nodes":["in","out"]},
    {"name":"C1","model":"capacitor","nodes":["out","0"],"params":{"c":"100u"}},
    {"name":"R1","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}}
  ]}"#;
  let result = run(netlist, options(60e-3, Method::Trap)).unwrap();
  let out = &result.nodes["out"];
  let peak = out.iter().copied().fold(f64::MIN, f64::max);
  assert!(peak > 9.0 && peak < 9.6, "peak {peak}");
  let last = *out.last().unwrap();
  assert!(last > 7.0, "ripple floor {last}");
}

#[test]
fn warnings_keep_peak_and_time() {
  let netlist = r#"{"instances":[
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":100,"freq":"1k"}},
    {"name":"C1","model":"capacitor","nodes":["in","0"],"params":{"c":"1n","vmax":50}}
  ]}"#;
  let result = run(netlist, options(1e-3, Method::Trap)).unwrap();
  assert_eq!(result.warnings.len(), 1);
  let warning = &result.warnings[0];
  assert_eq!(warning.instance, "C1");
  assert!(warning.value > 99.0, "{warning:?}");
  assert!(
    [0.25e-3, 0.75e-3]
      .iter()
      .any(|peak| (warning.time - peak).abs() < 2e-5),
    "{warning:?}"
  );
}

#[test]
fn rejects_bad_stop_time() {
  let netlist = r#"{"instances":[{"name":"R1","model":"resistor","nodes":["a","0"]}]}"#;
  assert_eq!(
    run(netlist, options(0.0, Method::Trap)).unwrap_err(),
    "Stop time must be positive"
  );
}

#[test]
fn session_steps_with_terminal_currents() {
  let netlist: Netlist = serde_json::from_str(&format!(
    r#"{{"instances":[{STEP},
    {{"name":"R1","model":"resistor","nodes":["in","out"],"params":{{"r":"1k"}}}},
    {{"name":"C1","model":"capacitor","nodes":["out","0"],"params":{{"c":"1u"}}}}]}}"#
  ))
  .unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let mut run = Transient::new(circuit, &options(2e-3, Method::Trap)).unwrap();
  let out = run
    .circuit()
    .names
    .iter()
    .position(|name| name == "out")
    .unwrap();
  let mut steps = 0;
  while !run.done() {
    run.step().unwrap();
    steps += 1;
    let terminals = run.terminals();
    let resistor = (1.0 - run.solution()[out]) / 1e3;
    assert!(
      (terminals[2] - resistor).abs() < 1e-6,
      "R1 at {}",
      run.time()
    );
    assert!((terminals[2] + terminals[3]).abs() < 1e-9);
    assert!(
      (terminals[4] - terminals[2]).abs() < 1e-5,
      "C1 at {}",
      run.time()
    );
  }
  assert!(steps > 10);
  assert!((run.time() - 2e-3).abs() < 1e-12);
  assert!((run.solution()[out] - (1.0 - (-2.0f64).exp())).abs() < 2e-3);
}

#[test]
fn endless_session_runs_past_stop() {
  let netlist: Netlist = serde_json::from_str(
    r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":5}},
      {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
      {"name":"C1","model":"capacitor","nodes":["out","0"],"params":{"c":"1u"}}
    ]}"#,
  )
  .unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let options = TranOptions {
    tstop: 1e-3,
    endless: true,
    ..TranOptions::default()
  };
  let mut run = Transient::new(circuit, &options).unwrap();
  while run.time() < 5e-3 {
    run.step().unwrap();
  }
  assert!(!run.done());
}

fn pwl_expected(time: f64) -> f64 {
  let table = [(0.0, 0.0), (1e-3, 2.0), (2e-3, 2.0), (3e-3, -1.0)];
  let local = time % 4e-3;
  table
    .windows(2)
    .find(|pair| local <= pair[1].0)
    .map(|pair| pair[0].1 + (pair[1].1 - pair[0].1) * (local - pair[0].0) / (pair[1].0 - pair[0].0))
    .unwrap_or(-1.0)
}

#[test]
fn pwl_source_follows_points_and_repeats() {
  let netlist = r#"{"instances":[
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":3,"points":[0,0,"1m",2,"2m",2,"3m",-1],"cycle":"4m"}},
    {"name":"R1","model":"resistor","nodes":["in","0"],"params":{"r":"1k"}}]}"#;
  let result = run(netlist, options(10e-3, Method::Trap)).unwrap();
  for corner in [1e-3, 2e-3, 3e-3, 4e-3, 5e-3, 7e-3] {
    assert!(
      result
        .times
        .iter()
        .any(|time| (time - corner).abs() < 1e-12),
      "missing {corner}"
    );
  }
  let error = max_error(&result, &result.nodes["in"], pwl_expected, 0.0);
  assert!(error < 1e-9, "error {error}");
}

#[test]
fn pwl_accepts_text_points_and_rejects_bad_tables() {
  let text = r#"{"instances":[
    {"name":"I1","model":"isource","nodes":["out","0"],"params":{"wave":3,"points":"0 0, 1m 1m"}},
    {"name":"R1","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}}]}"#;
  let result = run(text, options(2e-3, Method::Trap)).unwrap();
  let last = *result.nodes["out"].last().unwrap();
  assert!((last - 1.0).abs() < 1e-6, "last {last}");
  for points in [r#""0 0 1m""#, r#""1m 0 0 1""#, r#""0 x""#] {
    let bad = format!(
      r#"{{"instances":[{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"wave":3,"points":{points}}}}},
        {{"name":"R1","model":"resistor","nodes":["in","0"],"params":{{"r":"1k"}}}}]}}"#
    );
    let error = run(&bad, options(1e-3, Method::Trap)).unwrap_err();
    assert!(error.contains("V1"), "{error}");
  }
}
