#[cfg(target_os = "macos")]
mod drag;
#[cfg(target_os = "macos")]
mod notices;
mod server;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use server::Server;
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_window_state::StateFlags;

const MAIN: &str = "main";
static POPUPS: AtomicUsize = AtomicUsize::new(0);

#[tauri::command]
fn notify(app: AppHandle, id: String, title: String, body: String) {
  #[cfg(target_os = "macos")]
  notices::show(&app, id, title, body);
}

#[tauri::command]
fn drag_file(app: AppHandle, window: WebviewWindow, path: String, image: Option<String>) {
  #[cfg(target_os = "macos")]
  drag::start(&app, &window, path, image);
}

pub fn show(window: &WebviewWindow) {
  let _ = window.show();
  let _ = window.unminimize();
  let _ = window.set_focus();
}

fn is_ours(url: &Url, port: u16) -> bool {
  match url.scheme() {
    "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1")) && url.port() == Some(port),
    "about" | "blob" | "data" | "tauri" => true,
    _ => false,
  }
}

fn open_outside(url: &Url) {
  if matches!(url.scheme(), "http" | "https" | "mailto") {
    let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn();
  }
}

fn free_name(wanted: &Path) -> PathBuf {
  let name = wanted.file_stem().unwrap_or_default().to_string_lossy();
  let end = wanted.extension().map(|end| format!(".{}", end.to_string_lossy())).unwrap_or_default();
  let named = |i: usize| if i == 0 { wanted.to_path_buf() } else { wanted.with_file_name(format!("{name} {i}{end}")) };
  (0..).map(named).find(|path| !path.exists()).unwrap()
}

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

fn prepare<'a>(builder: Builder<'a>, app: &AppHandle, label: String, port: u16) -> Builder<'a> {
  let (owner, opener) = (app.clone(), app.clone());
  builder
    .disable_drag_drop_handler()
    .zoom_hotkeys_enabled(true)
    .background_throttling(BackgroundThrottlingPolicy::Throttle)
    .on_navigation(move |url| {
      if is_ours(url, port) {
        return true;
      }
      open_outside(url);
      if label != MAIN {
        if let Some(popup) = owner.get_webview_window(&label) {
          let _ = popup.close();
        }
      }
      false
    })
    .on_new_window(move |url, features| {
      if !is_ours(&url, port) {
        open_outside(&url);
        return NewWindowResponse::Deny;
      }
      let label = format!("popup{}", POPUPS.fetch_add(1, Ordering::Relaxed));
      let blank = WebviewUrl::External("about:blank".parse().unwrap());
      let popup = WebviewWindowBuilder::new(&opener, &label, blank).title("AION").window_features(features);
      let popup = prepare(popup, &opener, label, port).on_document_title_changed(|window, title| {
        let _ = window.set_title(&title);
      });
      match popup.build() {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
      }
    })
    .on_download(|view, event| {
      match event {
        DownloadEvent::Requested { destination, .. } => {
          let name = destination.file_name().map(PathBuf::from).unwrap_or_else(|| "download".into());
          if let Ok(folder) = view.path().download_dir() {
            *destination = free_name(&folder.join(name));
          }
        }
        DownloadEvent::Finished { path, success, .. } => {
          let name = path.as_deref().and_then(Path::file_name).unwrap_or_default().to_string_lossy().to_string();
          let title = if success { "Saved to Downloads" } else { "Download failed" };
          notify(view.app_handle().clone(), "download".into(), title.into(), name);
        }
        _ => {}
      }
      true
    })
}

fn source(app: &AppHandle) -> tauri::Result<PathBuf> {
  let paths = app.path();
  let live = std::fs::read_to_string(paths.home_dir()?.join(".aion/source")).map(|text| PathBuf::from(text.trim())).ok();
  match live.filter(|folder| folder.is_absolute() && folder.join("server.js").is_file()) {
    Some(folder) => Ok(folder),
    None => Ok(paths.resource_dir()?.join("server")),
  }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
  let menu = Menu::default(app)?;
  let reload = MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?;
  menu.append(&Submenu::with_items(app, "Page", true, &[&reload])?)?;
  Ok(menu)
}

fn open_main(app: &AppHandle, server: Arc<Server>) -> tauri::Result<()> {
  let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::default())
    .title("AION")
    .inner_size(1440.0, 900.0)
    .min_inner_size(380.0, 480.0)
    .initialization_script(include_str!("page.js"));
  let window = prepare(builder, app, MAIN.into(), server.port).build()?;
  std::thread::spawn(move || match server.ensure() {
    Ok(()) => {
      let _ = window.navigate(server.address().parse().unwrap());
      server.watch();
    }
    Err(error) => {
      let _ = window.eval(format!("document.body.className = 'bad'; document.querySelector('p').textContent = {}", serde_json::json!(error)));
    }
  });
  Ok(())
}

fn quit_on_signal(app: AppHandle, signals: libc::sigset_t) {
  std::thread::spawn(move || {
    let mut signal = 0;
    unsafe { libc::sigwait(&signals, &mut signal) };
    app.exit(0);
  });
}

fn hold_signals() -> libc::sigset_t {
  unsafe {
    let mut signals = std::mem::zeroed();
    libc::sigemptyset(&mut signals);
    libc::sigaddset(&mut signals, libc::SIGTERM);
    libc::sigaddset(&mut signals, libc::SIGINT);
    libc::pthread_sigmask(libc::SIG_BLOCK, &signals, std::ptr::null_mut());
    signals
  }
}

fn main() {
  let signals = hold_signals();
  let remember = tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).with_filter(|label| label == MAIN);
  let app = tauri::Builder::default()
    .plugin(remember.build())
    .invoke_handler(tauri::generate_handler![notify, drag_file])
    .menu(build_menu)
    .on_menu_event(|app, event| {
      if event.id() != "reload" {
        return;
      }
      if let Some(window) = app.webview_windows().values().find(|window| window.is_focused().unwrap_or(false)) {
        let _ = window.eval("location.reload()");
      }
    })
    .on_window_event(|window, event| {
      if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == MAIN {
          api.prevent_close();
          let _ = window.hide();
        }
      }
    })
    .setup(move |app| {
      let handle = app.handle().clone();
      quit_on_signal(handle.clone(), signals);
      let server = Arc::new(Server::new(source(&handle)?));
      app.manage(server.clone());
      #[cfg(target_os = "macos")]
      notices::listen(&handle);
      open_main(&handle, server)?;
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("AION could not open");
  app.run(|app, event| match event {
    #[cfg(target_os = "macos")]
    RunEvent::Reopen { .. } => {
      if let Some(window) = app.get_webview_window(MAIN) {
        show(&window);
      }
    }
    RunEvent::Exit => app.state::<Arc<Server>>().stop(),
    _ => {}
  });
}
