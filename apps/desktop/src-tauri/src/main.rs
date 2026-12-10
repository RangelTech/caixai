// Gesthor desktop: sobe o servidor local (sidecar compilado com Bun) e abre a janela nele.
// Toda a regra de negócio está no servidor local (a mesma API da nuvem sobre SQLite);
// este processo só cuida de janela, bandeja, início com o sistema e ciclo de vida.
//
// Função do computador (spec 81 itens 12-14): o servidor local diz a função (caixa, totem, cozinha...). Ela define
// - a janela: Totem, Ponto e Cozinha abrem em tela cheia sem bordas (modo quiosque);
// - o início com o sistema (ligado em toda função menos "livre");
// - a saída: fechar no X manda para a bandeja; "Sair" pela bandeja pede o PIN de um gerente quando há função.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Porta do servidor local. Só escuta em 127.0.0.1 (o modo servidor da loja usa 0.0.0.0, configurado à parte).
const PORTA: u16 = 4517;
const ESPERA_MAXIMA: Duration = Duration::from_secs(20);

struct Sidecar(Mutex<Option<CommandChild>>);

fn servidor_no_ar() -> bool {
    TcpStream::connect_timeout(&([127, 0, 0, 1], PORTA).into(), Duration::from_millis(200)).is_ok()
}

/// GET simples no servidor local (sem biblioteca HTTP): devolve o JSON da resposta.
fn local_json(caminho: &str) -> Option<serde_json::Value> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], PORTA).into(), Duration::from_millis(500)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    write!(s, "GET {caminho} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").ok()?;
    let mut bruto = Vec::new();
    let _ = s.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto);
    let corpo = texto.split("\r\n\r\n").nth(1)?;
    // resposta pode vir em partes (chunked): pega do primeiro "{" ao último "}"
    let (ini, fim) = (corpo.find('{')?, corpo.rfind('}')?);
    serde_json::from_str(&corpo[ini..=fim]).ok()
}

/// Função deste computador, lida do servidor local (funciona sem internet: vem do terminal sincronizado).
#[derive(Default)]
struct Funcao {
    quiosque: bool,
    inicia_com_sistema: bool,
}

fn ler_funcao() -> Funcao {
    match local_json("/local/funcao") {
        Some(v) => Funcao {
            quiosque: v.get("quiosque").and_then(|x| x.as_bool()).unwrap_or(false),
            inicia_com_sistema: v.get("inicia_com_sistema").and_then(|x| x.as_bool()).unwrap_or(false),
        },
        None => Funcao::default(),
    }
}

fn mostrar(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("principal") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// "Sair" pela bandeja: sem função (ou já liberado com o PIN), fecha; com função, mostra a janela pedindo o PIN.
fn sair_pela_bandeja(app: &AppHandle) {
    let liberada = local_json("/local/funcao").and_then(|v| v.get("liberada").and_then(|x| x.as_bool())).unwrap_or(true);
    if liberada {
        app.exit(0);
        return;
    }
    mostrar(app);
    if let Some(w) = app.get_webview_window("principal") {
        // abre a tela de PIN do gerente (o mesmo atalho escondido Ctrl+Shift+F12 da tela)
        let _ = w.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'F12',ctrlKey:true,shiftKey:true}))");
    }
}

fn main() {
    tauri::Builder::default()
        // uma janela só: abrir de novo traz a que já existe para frente (inclusive da bandeja)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| mostrar(app)))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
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

            let no_ar = servidor_no_ar();
            let funcao = if no_ar { ler_funcao() } else { Funcao::default() };

            // início com o sistema acompanha a função (o dono troca a função em Computadores)
            let auto = app.autolaunch();
            let _ = if funcao.inicia_com_sistema { auto.enable() } else { auto.disable() };

            let url = if no_ar {
                WebviewUrl::External(format!("http://127.0.0.1:{PORTA}/").parse().expect("url local"))
            } else {
                // página de erro empacotada: o servidor local não subiu (porta ocupada, antivírus...)
                WebviewUrl::App("index.html".into())
            };
            let mut janela = WebviewWindowBuilder::new(app, "principal", url)
                .title("Gesthor")
                .inner_size(1280.0, 800.0)
                .min_inner_size(1024.0, 640.0);
            if funcao.quiosque {
                janela = janela.fullscreen(true).decorations(false);
            }
            // ditado (spec 89 §9.4): a janela só abre o servidor local (127.0.0.1), então o pedido de microfone é aceito
            // sozinho, sem o aviso do WebView2. Os argumentos substituem os padrões do Tauri, por isso eles vão junto.
            // O Windows ainda pode pedir, uma vez, a permissão de microfone para apps (Configurações > Privacidade).
            #[cfg(windows)]
            {
                janela = janela.additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --use-fake-ui-for-media-stream");
            }
            janela.build()?;

            // bandeja: abrir e sair (sair pede PIN quando o computador tem função)
            let abrir = MenuItem::with_id(app, "abrir", "Abrir o Gesthor", true, None::<&str>)?;
            let sair = MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&abrir, &sair])?;
            let mut bandeja = TrayIconBuilder::with_id("caixai").tooltip("Gesthor").menu(&menu).on_menu_event(|app, ev| match ev.id().as_ref() {
                "abrir" => mostrar(app),
                "sair" => sair_pela_bandeja(app),
                _ => {}
            });
            if let Some(icone) = app.default_window_icon() {
                bandeja = bandeja.icon(icone.clone());
            }
            bandeja.build(app)?;
            Ok(())
        })
        // o X não fecha: manda para a bandeja (o caixa não pode "sumir" sem querer)
        .on_window_event(|janela, ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev {
                api.prevent_close();
                let _ = janela.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("não foi possível iniciar o Gesthor")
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
