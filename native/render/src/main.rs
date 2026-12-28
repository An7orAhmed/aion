#[cfg(target_os = "macos")]
mod page;
#[cfg(target_os = "macos")]
mod window;

#[cfg(target_os = "macos")]
fn read_requests() {
  use std::io::BufRead;
  for line in std::io::stdin().lock().lines() {
    let Ok(line) = line else { break };
    dispatch2::DispatchQueue::main().exec_async(move || page::handle(&line));
  }
  std::process::exit(0);
}

#[cfg(target_os = "macos")]
fn main() {
  use block2::RcBlock;
  use objc2::MainThreadMarker;
  use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSApplicationDidFinishLaunchingNotification};
  use objc2_foundation::{NSActivityOptions, NSNotification, NSNotificationCenter, NSProcessInfo, NSString};
  use std::ptr::NonNull;

  let mtm = MainThreadMarker::new().expect("main thread");
  let app = NSApplication::sharedApplication(mtm);
  app.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
  let _awake = NSProcessInfo::processInfo().beginActivityWithOptions_reason(NSActivityOptions::UserInitiatedAllowingIdleSystemSleep | NSActivityOptions::LatencyCritical, &NSString::from_str("Drawing a page"));
  let started = RcBlock::new(|_: NonNull<NSNotification>| {
    std::thread::spawn(read_requests);
  });
  let _started = unsafe { NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(NSApplicationDidFinishLaunchingNotification), None, None, &started) };
  app.run();
}

#[cfg(not(target_os = "macos"))]
fn main() {
  eprintln!("aion-render needs macOS");
  std::process::exit(1);
}
