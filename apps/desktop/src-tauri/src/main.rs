// Caixaí desktop: sobe o servidor local (sidecar compilado com Bun) e abre a janela nele.
// Toda a regra de negócio está no servidor local (a mesma API da nuvem sobre SQLite);
// este processo só cuida de janela, ciclo de vida e, depois, periféricos (impressora, balança).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Porta do servidor local. Só escuta em 127.0.0.1 (o modo servidor da loja usa 0.0.0.0, configurado à parte).
const PORTA: u16 = 4517;
const ESPERA_MAXIMA: Duration = Duration::from_secs(20);

struct Sidecar(Mutex<Option<CommandChild>>);

fn servidor_no_ar() -> bool {
    TcpStream::connect_timeout(&([127, 0, 0, 1], PORTA).into(), Duration::from_millis(200)).is_ok()
}

fn main() {
    tauri::Builder::default()
        // uma janela só: abrir de novo traz a que já existe para frente
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("principal") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let dados = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dados)?;
            let web = app.path().resource_dir()?.join("web");

            if !servidor_no_ar() {
                let (mut eventos, filho) = app
                    .shell()
                    .sidecar("caixai-local")?
                    .env("CAIXAI_DADOS", dados.to_string_lossy().to_string())
                    .env("CAIXAI_WEB", web.to_string_lossy().to_string())
                    .env("CAIXAI_PORTA", PORTA.to_string())
                    .env("CAIXAI_VERSAO", app.package_info().version.to_string())
                    .spawn()?;
                app.manage(Sidecar(Mutex::new(Some(filho))));
                // drena a saída do servidor local (senão o processo pode travar com o buffer cheio)
                tauri::async_runtime::spawn(async move {
                    while let Some(ev) = eventos.recv().await {
                        match ev {
                            CommandEvent::Stdout(l) | CommandEvent::Stderr(l) => eprintln!("[local] {}", String::from_utf8_lossy(&l).trim_end()),
                            CommandEvent::Terminated(t) => eprintln!("[local] encerrado: {:?}", t.code),
                            _ => {}
                        }
                    }
                });
            }

            let inicio = Instant::now();
            while !servidor_no_ar() && inicio.elapsed() < ESPERA_MAXIMA {
                std::thread::sleep(Duration::from_millis(100));
            }

            let url = if servidor_no_ar() {
                WebviewUrl::External(format!("http://127.0.0.1:{PORTA}/").parse().expect("url local"))
            } else {
                // página de erro empacotada: o servidor local não subiu (porta ocupada, antivírus...)
                WebviewUrl::App("index.html".into())
            };
            WebviewWindowBuilder::new(app, "principal", url)
                .title("Caixaí")
                .inner_size(1280.0, 800.0)
                .min_inner_size(1024.0, 640.0)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("não foi possível iniciar o Caixaí")
        .run(|app, ev| {
            if let RunEvent::Exit = ev {
                if let Some(s) = app.try_state::<Sidecar>() {
                    if let Some(filho) = s.0.lock().expect("sidecar").take() {
                        let _ = filho.kill();
                    }
                }
            }
        });
}
