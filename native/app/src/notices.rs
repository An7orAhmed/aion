use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest, UNNotificationResponse, UNUserNotificationCenter, UNUserNotificationCenterDelegate};
use tauri::{AppHandle, Manager};

define_class!(
  #[unsafe(super(NSObject))]
  #[name = "AionNotices"]
  #[ivars = AppHandle]
  struct Clicks;

  unsafe impl NSObjectProtocol for Clicks {}

  unsafe impl UNUserNotificationCenterDelegate for Clicks {
    #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
    fn clicked(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &block2::DynBlock<dyn Fn()>) {
      let id = response.notification().request().identifier().to_string();
      if let Some(window) = self.ivars().get_webview_window("main") {
        crate::show(&window);
        let _ = window.eval(format!("window.__aionNoticeClick?.({})", serde_json::json!(id)));
      }
      done.call(());
    }
  }
);

fn center() -> Option<Retained<UNUserNotificationCenter>> {
  NSBundle::mainBundle().bundleIdentifier().map(|_| UNUserNotificationCenter::currentNotificationCenter())
}

pub fn listen(app: &AppHandle) {
  safely(|| attach(app));
}

fn attach(app: &AppHandle) {
  let Some(center) = center() else { return };
  let clicks: Retained<Clicks> = unsafe { msg_send![super(Clicks::alloc().set_ivars(app.clone())), init] };
  center.setDelegate(Some(ProtocolObject::from_ref(&*clicks)));
  std::mem::forget(clicks);
}

fn safely(work: impl FnOnce()) {
  if let Err(error) = objc2::exception::catch(std::panic::AssertUnwindSafe(work)) {
    eprintln!("Notification: {error:?}");
  }
}

pub fn show(app: &AppHandle, id: String, title: String, body: String) {
  let _ = app.run_on_main_thread(move || safely(|| send(&id, &title, &body)));
}

fn send(id: &str, title: &str, body: &str) {
  let Some(center) = center() else { return };
  let content = UNMutableNotificationContent::new();
  content.setTitle(&NSString::from_str(title));
  content.setBody(&NSString::from_str(body));
  let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(id), &content, None);
  let add = RcBlock::new(move |is_allowed: Bool, _error: *mut NSError| {
    if is_allowed.as_bool() {
      if let Some(center) = self::center() {
        center.addNotificationRequest_withCompletionHandler(&request, None);
      }
    }
  });
  center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &add);
}
