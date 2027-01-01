use khdl::digital::{DExpr, Design, Instr, Storage, Target};
use khdl::model::{DEFAULT_TEMPERATURE, Model};
use khdl::vm::Inputs;
use khdl::{compile, Diagnostic};

fn compile_one(source: &str) -> Model {
  let mut models = compile(source).unwrap_or_else(|errors| panic!("{errors:#?}"));
  models.remove(0)
}

fn design(model: &Model) -> &Design {
  model.digital.as_deref().expect("digital design")
}

fn messages(source: &str) -> Vec<String> {
  compile(source)
    .expect_err("expected errors")
    .into_iter()
    .map(|error: Diagnostic| error.message)
    .collect()
}

#[test]
fn inverter_pins_and_bridge() {
  let model = compile_one(
    "module inv(a, y);
      input a;
      output y;
      assign #2n y = ~a;
    endmodule",
  );
  assert_eq!(model.ports, ["a", "y"]);
  assert!(model.internal.is_empty());
  assert!(model.linear);
  let family = model.param_index("family").expect("family param");
  assert_eq!(model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap()[family], 0.0);
  let design = design(&model);
  assert_eq!(design.assigns.len(), 1);
  assert_eq!(design.assigns[0].reads, [0]);

  let mut registers = Vec::new();
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  design.delay_program.run(&Inputs::new(&[], &params), &mut registers);
  assert!((registers[design.delays[0] as usize] - 2e-9).abs() < 1e-18);

  let drives = [0.0; 5].iter().chain(&[0.0, 5.0, -1.0, -1.0, 0.02]).copied().collect::<Vec<_>>();
  let unknowns = [0.0, 4.0];
  let inputs = Inputs { drives: &drives, time: 1e-6, ..Inputs::new(&unknowns, &params) };
  model.program.run(&inputs, &mut registers);
  assert_eq!(model.residual.len(), 1);
  let (row, reg) = model.residual[0];
  assert_eq!(row, 1);
  assert!((registers[reg as usize] - 0.02 * (4.0 - 5.0)).abs() < 1e-12);
}

#[test]
fn output_ramp_is_linear() {
  let model = compile_one("module buf1(a, y); input a; output y; assign y = a; endmodule");
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  let drives = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 5.0, 1.0, 3.0, 1.0];
  let unknowns = [0.0, 0.0];
  let mut registers = Vec::new();
  let inputs = Inputs { drives: &drives, time: 2.0, ..Inputs::new(&unknowns, &params) };
  model.program.run(&inputs, &mut registers);
  assert!((registers[model.residual[0].1 as usize] + 2.5).abs() < 1e-12);
}

#[test]
fn vector_ports_expand_to_bits() {
  let model = compile_one(
    "module count(clk, q);
      input clk;
      output reg [3:0] q;
      always @(posedge clk) q <= q + 1;
    endmodule",
  );
  assert_eq!(model.ports, ["clk", "q[0]", "q[1]", "q[2]", "q[3]"]);
  let design = design(&model);
  assert_eq!(design.signals[1].storage, Storage::Variable);
  let code = &design.processes[0].code;
  assert!(matches!(code[0], Instr::Wait(_)));
  assert!(matches!(&code[1], Instr::Assign { nonblocking: true, target: Target::Whole(1), .. }));
  assert_eq!(code[2], Instr::Jump(0));
}

#[test]
fn non_ansi_reg_and_ascending_range() {
  let model = compile_one(
    "module m(d, q);
      input [0:1] d;
      output q;
      reg q;
      always @* q = d[0];
    endmodule",
  );
  assert_eq!(model.ports, ["d[1]", "d[0]", "q"]);
  let design = design(&model);
  assert_eq!(design.signals[1].storage, Storage::Variable);
  let Instr::Assign { value, .. } = &design.processes[0].code[1] else { panic!() };
  assert_eq!(*value, DExpr::Slice(0, 1, 1));
  let Instr::Wait(triggers) = &design.processes[0].code[0] else { panic!() };
  assert_eq!(triggers.len(), 1);
  assert_eq!(triggers[0].signal, 0);
}

#[test]
fn param_widths_and_case() {
  let model = compile_one(
    "module mux(s, a, b, y);
      parameter integer N = 8;
      input s;
      input [N-1:0] a, b;
      output reg [N-1:0] y;
      always @(*) case (s) 1'b0: y = a; default: y = b; endcase
    endmodule",
  );
  assert_eq!(model.ports.len(), 1 + 8 + 8 + 8);
  let design = design(&model);
  assert!(design.processes[0].code.iter().any(|instr| matches!(instr, Instr::Branch { .. })));
}

#[test]
fn custom_family_param_is_kept() {
  let model = compile_one(
    "module g(a, y);
      parameter integer family = 2;
      input a; output y;
      assign y = a;
    endmodule",
  );
  assert_eq!(model.params.iter().filter(|param| param.name == "family").count(), 1);
}

#[test]
fn digital_errors() {
  assert!(messages("module m(a, y); input a; output y; reg y; assign y = a; endmodule")[0].contains("use a wire"));
  assert!(messages("module m(a, y); input a; output y; always @* y = a; endmodule")[0].contains("must be a reg"));
  assert!(messages("module m(a, y); input a; output reg y; always y = a; endmodule")[0].contains("timing"));
  assert!(messages("module m(a, y); input a; output wire y; assign a = y; endmodule")[0].contains("cannot be assigned"));
  assert!(messages("module m(a, y); input a; output wire y; assign y = a * 1.5; endmodule")[0].contains("whole numbers"));
  assert!(messages("module m(a, y); input a; output reg [99:0] y; endmodule")[0].contains("1 to 64"));
  assert!(messages("module m(a, y); input a; wire y; assign y = a; endmodule")[0].contains("needs input"));
}
