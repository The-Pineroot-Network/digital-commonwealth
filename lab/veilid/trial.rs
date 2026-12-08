//! Multi-node isolated Round 3 trial exercising peer formation, signed DHT storage,
//! founder shutdown with clean client recovery, and VLD0 end-to-end encrypted payloads.

use crate::settings::*;
use crate::tools::block_on;
use std::ffi::OsString;
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use veilid_core::tools::sleep;
use veilid_core::*;

const READY_TIMEOUT: Duration = Duration::from_secs(20);
const POLL_MS: u32 = 250;
const NETWORK_KEY_PASSWORD: &str = "commonwealth-round3-isolated-trial";

static DIR_SEQ: AtomicU32 = AtomicU32::new(0);

#[derive(Clone)]
struct NodeSpec {
    name: &'static str,
    ip: IpAddr,
    listen_host: String,
    port: u16,
    ws_port: Option<u16>,
    dir: PathBuf,
    keypair: KeyPair,
}

fn trial_dir(label: &str) -> PathBuf {
    let seq = DIR_SEQ.fetch_add(1, Ordering::AcqRel);
    let dir = std::env::temp_dir().join(format!(
        "veilid-r3-{}-{}-{}",
        std::process::id(),
        label,
        seq
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("should make trial dir");
    dir
}

static PORT_SEQ: AtomicU32 = AtomicU32::new(0);

fn free_port_on(ip: IpAddr) -> u16 {
    let seq = PORT_SEQ.fetch_add(1, Ordering::AcqRel);
    let base = 15_000u16 + ((seq as u16) * 32) % 15_000;
    for i in 0..32 {
        let port = base + i;
        let Ok(_udp) = UdpSocket::bind((ip, port)) else {
            continue;
        };
        if TcpListener::bind((ip, port)).is_ok() {
            return port;
        }
    }
    panic!("no free port on {}", ip);
}

fn format_socket_addr(ip: IpAddr, port: u16) -> String {
    match ip {
        IpAddr::V4(v4) => format!("{}:{}", v4, port),
        IpAddr::V6(v6) => format!("[{}]:{}", v6, port),
    }
}

fn format_listen_addr(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{}]:{}", host, port)
    } else {
        format!("{}:{}", host, port)
    }
}

fn format_udp_url(ip: IpAddr, port: u16) -> String {
    format!("udp://{}", format_socket_addr(ip, port))
}

fn mint_bootstrap_record(
    crypto: &CryptoSystemGuard<'_>,
    signer: &KeyPair,
    node_pub: &PublicKey,
    ip: IpAddr,
    port: u16,
) -> String {
    let unsigned = format!(
        "1|0|{}|{}|T{},U{}|{}|",
        node_pub,
        ip,
        port,
        port,
        Timestamp::now().as_u64() / 1_000_000u64
    );
    let sig = crypto
        .sign(&signer.key(), &signer.secret(), unsigned.as_bytes())
        .expect("should sign bootstrap record");
    format!("{}{}", unsigned, sig)
}

#[allow(clippy::too_many_arguments)]
fn write_node_config(
    spec: &NodeSpec,
    delete_state: bool,
    bootstrap_urls: &[String],
    bootstrap_keys: &[PublicKey],
    bootstrap_records: &[String],
    serve_direct_bootstrap: bool,
) -> PathBuf {
    let bootstrap_yaml = if bootstrap_urls.is_empty() {
        "[]".to_owned()
    } else {
        bootstrap_urls
            .iter()
            .map(|u| format!("\n                - '{u}'"))
            .collect::<String>()
    };
    let keys_yaml = if bootstrap_keys.is_empty() {
        "[]".to_owned()
    } else {
        bootstrap_keys
            .iter()
            .map(|k| format!("\n                - '{k}'"))
            .collect::<String>()
    };
    let records_yaml = if bootstrap_records.is_empty() {
        "[]".to_owned()
    } else {
        bootstrap_records
            .iter()
            .map(|r| format!("\n                - '{r}'"))
            .collect::<String>()
    };

    let ws_block = match spec.ws_port {
        Some(ws_port) => format!(
            "            ws:\n                connect: true\n                listen: true\n                listen_address: '{}'",
            format_listen_addr(&spec.listen_host, ws_port)
        ),
        None => "            ws:\n                connect: false\n                listen: false".to_owned(),
    };

    let conf = format!(
        r#"
daemon:
    enabled: false
client_api:
    ipc_enabled: false
    network_enabled: false
auto_attach: false
logging:
    system:
        enabled: false
    terminal:
        enabled: false
    file:
        enabled: false
    api:
        enabled: false
core:
    protected_store:
        allow_insecure_fallback: true
        always_use_insecure_storage: true
        directory: '{dir}/protected_store'
        delete: {delete_state}
    table_store:
        directory: '{dir}/table_store'
        delete: {delete_state}
    block_store:
        directory: '{dir}/block_store'
        delete: {delete_state}
    network:
        network_key_password: '{net_pw}'
        upnp: false
        detect_address_changes: false
        routing_table:
            public_keys:
                - '{pub_key}'
            secret_keys:
                - '{sec_key}'
            bootstrap: {bootstrap_yaml}
            bootstrap_keys: {keys_yaml}
            bootstrap_records: {records_yaml}
            serve_direct_bootstrap: {serve_direct_bootstrap}
        protocol:
            udp:
                enabled: true
                listen_address: '{listen_addr}'
            tcp:
                connect: true
                listen: true
                listen_address: '{listen_addr}'
{ws_block}
"#,
        dir = spec.dir.display(),
        delete_state = delete_state,
        net_pw = NETWORK_KEY_PASSWORD,
        pub_key = spec.keypair.key(),
        sec_key = spec.keypair.secret(),
        bootstrap_yaml = bootstrap_yaml,
        keys_yaml = keys_yaml,
        records_yaml = records_yaml,
        serve_direct_bootstrap = serve_direct_bootstrap,
        listen_addr = format_listen_addr(&spec.listen_host, spec.port),
        ws_block = ws_block,
    );
    let path = spec.dir.join("veilid-server.conf");
    std::fs::write(&path, conf).expect("should write node config");
    path
}

async fn start_node(spec: &NodeSpec, config_path: &Path) -> VeilidAPI {
    let settings = Settings::try_new(Some(&OsString::from(config_path)))
        .expect("should load node settings");
    assert!(
        settings.unknown_keys.is_empty(),
        "node {} config has unknown keys: {:?}",
        spec.name,
        settings.unknown_keys
    );
    let mut core_config = settings
        .get_core_config(0, 0)
        .expect("should map node core config");
    core_config.program_name = "digital-commonwealth-veilid-trial".to_owned();
    core_config.namespace = spec.name.to_owned();

    let update_callback: UpdateCallback = Arc::new(|_| {});
    let api = api_startup(update_callback, core_config)
        .await
        .expect("node startup should succeed");
    api.attach().await.expect("node attach should succeed");
    api
}

async fn wait_public_internet_ready(name: &str, api: &VeilidAPI) {
    let started = Instant::now();
    loop {
        let state = api.get_state().await.expect("should get state");
        let att = &state.attachment;
        if state.network.started && att.public_internet_ready && att.state.is_attached() {
            println!(
                "summary: node_ready {} state={:?} live_peers={} reliable_peers={} elapsed_ms={}",
                name,
                att.state,
                att.live_peer_count,
                att.reliable_peer_count,
                started.elapsed().as_millis()
            );
            return;
        }
        if started.elapsed() >= READY_TIMEOUT {
            let dialinfo = api.debug("dialinfo".to_owned()).await.unwrap_or_default();
            let peerinfo = api.debug("peerinfo".to_owned()).await.unwrap_or_default();
            let routes = api.debug("route list".to_owned()).await.unwrap_or_default();
            let entries = api.debug("entries".to_owned()).await.unwrap_or_default();
            panic!(
                "node {} did not reach public_internet_ready within {:?}; state={:?}\n-- dialinfo --\n{}\n-- peerinfo --\n{}\n-- routes --\n{}\n-- entries --\n{}",
                name, READY_TIMEOUT, state.attachment, dialinfo, peerinfo, routes, entries
            );
        }
        sleep(POLL_MS).await;
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(out, "{:02x}", b);
    }
    out
}

fn hex_decode(s: &str) -> Vec<u8> {
    assert!(s.len() % 2 == 0, "odd hex length");
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("valid hex"))
        .collect()
}

fn make_signed_payload(
    crypto: &CryptoSystemGuard<'_>,
    signer: &KeyPair,
    text: &str,
) -> Vec<u8> {
    let sig = crypto
        .sign(&signer.key(), &signer.secret(), text.as_bytes())
        .expect("should sign payload");
    let obj = json::object! {
        signer: signer.key().to_string(),
        signature: sig.to_string(),
        message: text,
    };
    obj.dump().into_bytes()
}

fn verify_signed_payload(
    crypto: &CryptoSystemGuard<'_>,
    bytes: &[u8],
    expected_signer: &PublicKey,
) -> String {
    let text = std::str::from_utf8(bytes).expect("signed payload should be utf8");
    let parsed = json::parse(text).expect("signed payload should be json");
    let signer = PublicKey::from_str(parsed["signer"].as_str().expect("missing signer"))
        .expect("valid signer key");
    assert_eq!(&signer, expected_signer, "signer mismatch");
    let sig = Signature::from_str(parsed["signature"].as_str().expect("missing signature"))
        .expect("valid signature");
    let message = parsed["message"].as_str().expect("missing message").to_owned();
    assert!(
        crypto
            .verify(&signer, message.as_bytes(), &sig)
            .expect("verify should succeed"),
        "signature verification failed"
    );
    message
}

async fn run_multi_node_trial() {
    assert!(
        ("example.com", 80).to_socket_addrs().is_err(),
        "DNS resolution must fail inside the isolated namespace"
    );
    let run_id = format!("r3-{}", Timestamp::now().as_u64());
    let crypto_init_dir = trial_dir("crypto-init");
    let bs_signer = Crypto::generate_keypair(CRYPTO_KIND_VLD0).expect("generate bootstrap signer");

    let node_defs: [(&str, &str, Option<&str>); 6] = [
        ("founder-a", "172.32.10.2", Some("founder-a-dual.local")),
        ("survivor-b", "172.32.11.2", Some("survivor-b-dual.local")),
        ("survivor-c", "172.32.12.2", Some("survivor-c-dual.local")),
        ("peer-e", "172.32.14.2", Some("peer-e-dual.local")),
        ("peer-f", "172.32.15.2", Some("peer-f-dual.local")),
        ("peer-g", "172.32.16.2", Some("peer-g-dual.local")),
    ];

    let specs: Vec<NodeSpec> = node_defs
        .iter()
        .map(|(name, ip_str, listen_host)| {
            let ip = IpAddr::from_str(ip_str).expect("valid ip");
            let port = free_port_on(ip);
            let ws_port = listen_host.map(|_| free_port_on(ip));
            NodeSpec {
                name,
                ip,
                listen_host: listen_host.unwrap_or(ip_str).to_owned(),
                port,
                ws_port,
                dir: trial_dir(name),
                keypair: Crypto::generate_keypair(CRYPTO_KIND_VLD0).expect("generate node keypair"),
            }
        })
        .collect();

    // Use a temporary unattached VeilidAPI just to sign bootstrap records via CryptoSystem
    let init_ip = IpAddr::V4(Ipv4Addr::new(172, 32, 9, 2));
    let init_spec = NodeSpec {
        name: "minter",
        ip: init_ip,
        listen_host: init_ip.to_string(),
        port: free_port_on(init_ip),
        ws_port: None,
        dir: crypto_init_dir.clone(),
        keypair: Crypto::generate_keypair(CRYPTO_KIND_VLD0).expect("generate minter keypair"),
    };
    let init_cfg = write_node_config(&init_spec, true, &[], &[], &[], false);
    let init_api = start_node(&init_spec, &init_cfg).await;
    let bootstrap_records: Vec<String> = {
        let crypto_mgr = init_api.crypto().expect("crypto manager");
        let cs = crypto_mgr.get(CRYPTO_KIND_VLD0).expect("VLD0 crypto");
        specs
            .iter()
            .map(|s| mint_bootstrap_record(&cs, &bs_signer, &s.keypair.key(), s.ip, s.port))
            .collect()
    };
    init_api.shutdown().await;
    let _ = std::fs::remove_dir_all(&crypto_init_dir);

    let bs_keys = vec![bs_signer.key()];
    let mut cfg_paths = Vec::with_capacity(specs.len());
    let mut apis = Vec::with_capacity(specs.len());

    for spec in &specs {
        let cfg_path = write_node_config(
            spec,
            false,
            &[],
            &bs_keys,
            &bootstrap_records,
            true,
        );
        let api = start_node(spec, &cfg_path).await;
        cfg_paths.push(cfg_path);
        apis.push(api);
    }

    for (spec, api) in specs.iter().zip(apis.iter()) {
        wait_public_internet_ready(spec.name, api).await;
    }
    println!("summary: multi_node_peering=PASS");

    // Test 01: Independent restart of survivor-b preserving its stored state
    {
        let api_b = apis.remove(1);
        api_b.shutdown().await;
        let api_b_restarted = start_node(&specs[1], &cfg_paths[1]).await;
        wait_public_internet_ready("survivor-b-restarted", &api_b_restarted).await;
        apis.insert(1, api_b_restarted);
    }
    println!("summary: independent_restart=PASS");

    let api_a = apis[0].clone();
    let api_b = apis[1].clone();
    let api_c = apis[2].clone();

    let crypto_a = api_a.crypto().expect("crypto_a");
    let cs_a = crypto_a.get(CRYPTO_KIND_VLD0).expect("VLD0 a");
    let crypto_b = api_b.crypto().expect("crypto_b");
    let cs_b = crypto_b.get(CRYPTO_KIND_VLD0).expect("VLD0 b");
    let crypto_c = api_c.crypto().expect("crypto_c");
    let cs_c = crypto_c.get(CRYPTO_KIND_VLD0).expect("VLD0 c");

    // Test 05 & 08 & 11: Alice generates portable VLD0 keypair, signs greeting, writes to DHT via founder-a
    let alice_kp = cs_a.generate_keypair();
    let owner_kp = cs_a.generate_keypair();
    let greeting_text = format!("Commonwealth Hello run={} seq=0", run_id);
    let greeting_bytes = make_signed_payload(&cs_a, &alice_kp, &greeting_text);

    let rc_a = api_a.routing_context().expect("rc_a");
    let rec = rc_a
        .create_dht_record(CRYPTO_KIND_VLD0, DHTSchema::dflt(2).expect("schema"), Some(owner_kp.clone()))
        .await
        .expect("create_dht_record on founder-a");
    let dht_key = rec.key().clone();
    assert_eq!(
        rc_a.set_dht_value(dht_key.clone(), 0, greeting_bytes.clone(), None)
            .await
            .expect("set_dht_value subkey 0"),
        None
    );

    // Replicate & verify from survivor-b and survivor-c
    let rc_b = api_b.routing_context().expect("rc_b");
    let _ = rc_b
        .open_dht_record(dht_key.clone(), None, None)
        .await
        .expect("survivor-b open_dht_record");
    let got_b = rc_b
        .get_dht_value(dht_key.clone(), 0, true)
        .await
        .expect("survivor-b get_dht_value")
        .expect("subkey 0 value present on survivor-b");
    assert_eq!(
        verify_signed_payload(&cs_b, got_b.data(), &alice_kp.key()),
        greeting_text
    );

    let rc_c = api_c.routing_context().expect("rc_c");
    let _ = rc_c
        .open_dht_record(dht_key.clone(), None, None)
        .await
        .expect("survivor-c open_dht_record");
    let got_c = rc_c
        .get_dht_value(dht_key.clone(), 0, true)
        .await
        .expect("survivor-c get_dht_value")
        .expect("subkey 0 value present on survivor-c");
    assert_eq!(
        verify_signed_payload(&cs_c, got_c.data(), &alice_kp.key()),
        greeting_text
    );

    // Tampered payload negative control
    assert!(
        !cs_b
            .verify(
                &alice_kp.key(),
                b"tampered greeting",
                &Signature::from_str(
                    json::parse(std::str::from_utf8(got_b.data()).unwrap()).unwrap()["signature"]
                        .as_str()
                        .unwrap()
                )
                .unwrap()
            )
            .unwrap(),
        "tampered message must fail verification"
    );

    // Export Alice's keypair into clean profile (survivor-c) and sign a challenge
    let exported_pub = alice_kp.key().to_string();
    let exported_sec = alice_kp.secret().to_string();
    let imported_alice_kp = KeyPair::new_from_parts(
        PublicKey::from_str(&exported_pub).expect("parse pub"),
        SecretKey::from_str(&exported_sec)
            .expect("parse sec")
            .into_value(),
    );
    let challenge = format!("portable-challenge-{}", run_id);
    let challenge_sig = cs_c
        .sign(
            &imported_alice_kp.key(),
            &imported_alice_kp.secret(),
            challenge.as_bytes(),
        )
        .expect("sign challenge with imported key");
    assert!(
        cs_b.verify(&alice_kp.key(), challenge.as_bytes(), &challenge_sig)
            .expect("verify challenge"),
        "survivor-b must verify challenge signed by exported Alice key"
    );
    println!("summary: signed_dht_record_and_portable_vld0=PASS");

    // Test 06: End-to-end encrypted payload for Bob using VLD0 cached_dh + encrypt_aead + sign
    let bob_kp = cs_b.generate_keypair();
    let operator_kp = cs_c.generate_keypair();
    let private_secret = format!("private-correspondence-{}", run_id);
    let aad = format!("commonwealth:msg:{}", run_id);
    let alice_bob_ss = cs_a
        .cached_dh(&bob_kp.key(), &alice_kp.secret())
        .expect("alice->bob cached_dh");
    let nonce = cs_a.random_nonce();
    let ciphertext = cs_a
        .encrypt_aead(
            private_secret.as_bytes(),
            &nonce,
            &alice_bob_ss,
            Some(aad.as_bytes()),
        )
        .expect("encrypt_aead");
    assert!(
        !ciphertext
            .windows(private_secret.len())
            .any(|w| w == private_secret.as_bytes()),
        "ciphertext must not contain plaintext"
    );
    let mut signed_blob = Vec::new();
    signed_blob.extend_from_slice(&nonce.bytes());
    signed_blob.extend_from_slice(&ciphertext);
    let env_sig = cs_a
        .sign(&alice_kp.key(), &alice_kp.secret(), &signed_blob)
        .expect("sign encrypted envelope");
    let enc_envelope = json::object! {
        sender: alice_kp.key().to_string(),
        nonce: hex_encode(&nonce.bytes()),
        ciphertext: hex_encode(&ciphertext),
        aad: aad.as_str(),
        signature: env_sig.to_string(),
    }
    .dump()
    .into_bytes();

    let enc_rec = rc_a
        .create_dht_record(CRYPTO_KIND_VLD0, DHTSchema::dflt(1).expect("schema"), None)
        .await
        .expect("create encrypted DHT record");
    let enc_key = enc_rec.key().clone();
    assert_eq!(
        rc_a.set_dht_value(enc_key.clone(), 0, enc_envelope.clone(), None)
            .await
            .expect("set encrypted DHT subkey 0"),
        None
    );

    // Fetch on survivor-b, inspect raw DHT storage + verify no plaintext leak
    let _ = rc_b
        .open_dht_record(enc_key.clone(), None, None)
        .await
        .expect("open encrypted DHT record on survivor-b");
    let enc_got_b = rc_b
        .get_dht_value(enc_key.clone(), 0, true)
        .await
        .expect("get encrypted DHT subkey 0")
        .expect("encrypted subkey present");
    assert!(
        !enc_got_b
            .data()
            .windows(private_secret.len())
            .any(|w| w == private_secret.as_bytes()),
        "replicated DHT envelope must not contain plaintext"
    );
    // Inspect intermediary remote_record_store on survivor-c (which never opened enc_key)
    let remote_list = api_c
        .debug("record list remote".to_owned())
        .await
        .expect("record list remote");
    let enc_opaque = enc_key.opaque().to_string();
    assert!(
        remote_list.contains(&enc_opaque),
        "survivor-c remote_record_store must hold replicated encrypted record {}; got:\n{}",
        enc_opaque,
        remote_list
    );
    let remote_info = api_c
        .debug(format!("record info {} 0", enc_opaque))
        .await
        .expect("record info on survivor-c");
    assert!(
        remote_info.contains("Local Subkey Info:\nSubkey not available")
            && remote_info.contains("Remote Subkey Info:")
            && remote_info.contains("EncryptedValueData"),
        "expected Remote Subkey Info with EncryptedValueData on survivor-c, got:\n{}",
        remote_info
    );
    assert!(
        !remote_info.contains(&private_secret) && !remote_info.contains("ciphertext"),
        "intermediary remote DHT storage must not expose plaintext or unencrypted envelope:\n{}",
        remote_info
    );

    let parsed_env = json::parse(std::str::from_utf8(enc_got_b.data()).unwrap()).unwrap();
    let parsed_nonce_bytes = hex_decode(parsed_env["nonce"].as_str().unwrap());
    let parsed_nonce = Nonce::new(&parsed_nonce_bytes);
    let parsed_ct = hex_decode(parsed_env["ciphertext"].as_str().unwrap());
    let parsed_aad = parsed_env["aad"].as_str().unwrap().as_bytes();
    let parsed_sig = Signature::from_str(parsed_env["signature"].as_str().unwrap()).unwrap();
    let parsed_sender = PublicKey::from_str(parsed_env["sender"].as_str().unwrap()).unwrap();

    // Operator key must fail AEAD decryption
    let op_ss = cs_c
        .cached_dh(&parsed_sender, &operator_kp.secret())
        .expect("operator cached_dh");
    assert!(
        cs_c.decrypt_aead(&parsed_ct, &parsed_nonce, &op_ss, Some(parsed_aad))
            .is_err(),
        "unrelated operator must fail AEAD decryption"
    );

    // Bob verifies signature and decrypts
    let mut check_blob = Vec::new();
    check_blob.extend_from_slice(&parsed_nonce.bytes());
    check_blob.extend_from_slice(&parsed_ct);
    assert!(
        cs_b.verify(&parsed_sender, &check_blob, &parsed_sig)
            .expect("verify sender sig"),
        "Bob must verify Alice signature on encrypted envelope"
    );
    let bob_alice_ss = cs_b
        .cached_dh(&parsed_sender, &bob_kp.secret())
        .expect("bob->alice cached_dh");
    let decrypted = cs_b
        .decrypt_aead(&parsed_ct, &parsed_nonce, &bob_alice_ss, Some(parsed_aad))
        .expect("Bob decrypt_aead");
    assert_eq!(decrypted, private_secret.as_bytes());
    println!("summary: e2e_vld0_encrypted_correspondence=PASS");

    // Test 04 & 11: Shut down founder-a and delete its stores
    let founder_ip = specs[0].ip;
    let founder_port = specs[0].port;
    let founder_dir = specs[0].dir.clone();
    drop(cs_a);
    drop(crypto_a);
    drop(rc_a);
    drop(api_a);
    let api_a_owned = apis.remove(0);
    api_a_owned.shutdown().await;
    std::fs::remove_dir_all(&founder_dir).expect("delete founder-a stores");
    assert!(
        TcpStream::connect((founder_ip, founder_port)).is_err(),
        "founder-a port must be closed after shutdown"
    );
    println!("summary: founder_shutdown=PASS");

    // Post-founder update via survivor-b using owner key
    let post_founder_text = format!("Commonwealth Hello post-founder run={} seq=1", run_id);
    let post_founder_bytes = {
        let cs_b = crypto_b.get(CRYPTO_KIND_VLD0).unwrap();
        make_signed_payload(&cs_b, &alice_kp, &post_founder_text)
    };
    rc_b.close_dht_record(dht_key.clone())
        .await
        .expect("close read-only dht_key on survivor-b");
    let _ = rc_b
        .open_dht_record(dht_key.clone(), Some(owner_kp.clone()), None)
        .await
        .expect("reopen dht_key with owner key on survivor-b");
    assert_eq!(
        rc_b.set_dht_value(dht_key.clone(), 1, post_founder_bytes.clone(), None)
            .await
            .expect("post-founder set_dht_value subkey 1"),
        None
    );

    // Start clean client fresh-d with empty storage, bootstrapping ONLY off survivor-b and survivor-c
    let fresh_ip = IpAddr::V4(Ipv4Addr::new(172, 32, 13, 2));
    let fresh_spec = NodeSpec {
        name: "fresh-d",
        ip: fresh_ip,
        listen_host: fresh_ip.to_string(),
        port: free_port_on(fresh_ip),
        ws_port: None,
        dir: trial_dir("fresh-d"),
        keypair: Crypto::generate_keypair(CRYPTO_KIND_VLD0).expect("generate fresh-d keypair"),
    };
    let fresh_bootstraps = vec![
        format_udp_url(specs[1].ip, specs[1].port),
        format_udp_url(specs[2].ip, specs[2].port),
    ];
    let fresh_cfg = write_node_config(&fresh_spec, true, &fresh_bootstraps, &bs_keys, &[], false);
    let api_d = start_node(&fresh_spec, &fresh_cfg).await;
    wait_public_internet_ready("fresh-d", &api_d).await;

    let rc_d = api_d.routing_context().expect("rc_d");
    let _ = rc_d
        .open_dht_record(dht_key.clone(), None, None)
        .await
        .expect("fresh-d open_dht_record");
    let got_d0 = rc_d
        .get_dht_value(dht_key.clone(), 0, true)
        .await
        .expect("fresh-d get_dht_value subkey 0")
        .expect("subkey 0 available after founder shutdown");
    let got_d1 = rc_d
        .get_dht_value(dht_key.clone(), 1, true)
        .await
        .expect("fresh-d get_dht_value subkey 1")
        .expect("subkey 1 post-founder update available");

    let crypto_d = api_d.crypto().expect("crypto_d");
    let cs_d = crypto_d.get(CRYPTO_KIND_VLD0).expect("VLD0 d");
    assert_eq!(
        verify_signed_payload(&cs_d, got_d0.data(), &alice_kp.key()),
        greeting_text
    );
    assert_eq!(
        verify_signed_payload(&cs_d, got_d1.data(), &alice_kp.key()),
        post_founder_text
    );
    println!("summary: post_founder_write_and_clean_client_dht_continuity=PASS");

    drop(cs_b);
    drop(crypto_b);
    drop(cs_c);
    drop(crypto_c);
    drop(cs_d);
    drop(crypto_d);
    api_d.shutdown().await;
    for api in apis {
        api.shutdown().await;
    }
    let _ = std::fs::remove_dir_all(&fresh_spec.dir);
    for spec in specs.iter().skip(1) {
        let _ = std::fs::remove_dir_all(&spec.dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multi_node_dht_and_crypto() {
        block_on(async {
            run_multi_node_trial().await;
        });
    }
}
