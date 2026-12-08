//! TransRead — native shell.
//!
//! The user interface is the same HTML/CSS/JS application that ships on the
//! web (`web/`), embedded into the binary and rendered by the system WebView2
//! runtime. That keeps the look, the layout and every feature identical to the
//! web build while removing the Python runtime from the shipped app.
//!
//! Why this stack: PDF rendering needs a full PDF engine (PDF.js), and the
//! interface is already a polished web app. Rewriting either in a native
//! toolkit would mean re-implementing them; a WebView shell reuses both and
//! still produces a small, fast-starting executable. See `README.md`.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

use tauri::Manager;

/// Reads a document chosen in the native open dialog.
///
/// Returning raw bytes keeps large PDFs out of the JS string bridge: the
/// frontend wraps the buffer in a `Uint8Array` and hands it to PDF.js.
#[tauri::command]
fn read_document(path: String) -> Result<Vec<u8>, String> {
    let yol = PathBuf::from(&path);
    if !yol.is_file() {
        return Err(format!("not a file: {path}"));
    }
    std::fs::read(&yol).map_err(|error| error.to_string())
}

/// Native save dialog used by "save translation as PDF".
#[tauri::command]
fn pick_save_path(suggested: String) -> Option<String> {
    rfd_save(&suggested)
}

#[cfg(windows)]
fn rfd_save(suggested: &str) -> Option<String> {
    // `rfd` is avoided on purpose: a single Win32 call is enough and keeps
    // the dependency tree (and therefore the binary) small.
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: *mut core::ffi::c_void,
        h_instance: *mut core::ffi::c_void,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *const u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *const u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        lpstr_cust_data: *const u16,
        lpfn_hook: *mut core::ffi::c_void,
        lp_template_name: *const u16,
        pv_reserved: *mut core::ffi::c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetSaveFileNameW(param: *mut OpenFileNameW) -> i32;
    }

    let mut tampon: Vec<u16> = OsStr::new(suggested)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let filtre: Vec<u16> = "PDF\0*.pdf\0All files\0*.*\0\0".encode_utf16().collect();
    let baslik: Vec<u16> = "Save translation".encode_utf16().chain(std::iter::once(0)).collect();

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: std::ptr::null_mut(),
        h_instance: std::ptr::null_mut(),
        lpstr_filter: filtre.as_ptr(),
        lpstr_custom_filter: std::ptr::null(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: tampon.as_mut_ptr(),
        n_max_file: tampon.len() as u32,
        lpstr_file_title: std::ptr::null(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: baslik.as_ptr(),
        // OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_EXPLORER
        flags: 0x0000_0002 | 0x0000_0800 | 0x0008_0000,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: std::ptr::null(),
        lpstr_cust_data: std::ptr::null(),
        lpfn_hook: std::ptr::null_mut(),
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let onay = unsafe { GetSaveFileNameW(&mut ofn) };
    if onay == 0 {
        return None;
    }
    let bitis = tampon.iter().position(|&c| c == 0).unwrap_or(tampon.len());
    Some(String::from_utf16_lossy(&tampon[..bitis]))
}

#[cfg(not(windows))]
fn rfd_save(_suggested: &str) -> Option<String> {
    None
}

/// Writes the exported PDF next to the chosen path.
#[tauri::command]
fn write_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(PathBuf::from(&path), bytes).map_err(|error| error.to_string())
}

/// Keeps the window title in sync with the open document.
#[tauri::command]
fn set_window_title(window: tauri::Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            read_document,
            pick_save_path,
            write_file,
            set_window_title
        ])
        .setup(|app| {
            // The Python build restored the last window size; the web build
            // keeps it in localStorage, so the shell only has to exist.
            if let Some(pencere) = app.get_webview_window("main") {
                let _ = pencere.show();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start TransRead");
}
