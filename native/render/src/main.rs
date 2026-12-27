#[cfg(target_os = "macos")]
mod page;
#[cfg(target_os = "macos")]
mod window;

#[cfg(target_os = "macos")]
fn main() {
  use dispatch2::DispatchQueue;
  use objc2::MainThreadMarker;
  use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
  use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
  use std::io::BufRead;

  let mtm = MainThreadMarker::new().expect("main thread");
  let app = NSApplication::sharedApplication(mtm);
  app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
  let _awake = NSProcessInfo::processInfo().beginActivityWithOptions_reason(NSActivityOptions::UserInitiatedAllowingIdleSystemSleep | NSActivityOptions::LatencyCritical, &NSString::from_str("Drawing a page"));
  std::thread::spawn(|| {
    for line in std::io::stdin().lock().lines() {
      let Ok(line) = line else { break };
      DispatchQueue::main().exec_async(move || page::handle(&line));
    }
    std::process::exit(0);
  });
  app.run();
}

#[cfg(not(target_os = "macos"))]
fn main() {
  eprintln!("aion-render needs macOS");
  std::process::exit(1);
}
