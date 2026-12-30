use kanatoko::soroban_sdk::{
    self, contracttype,
    testutils::Events,
    xdr::{ContractEventBody, ScAddress, ScVal},
    Address, Bytes, BytesN, IntoVal, Map, String, Symbol, TryFromVal, Val,
};
use kanatoko::{testnet, ScenarioFork};

const ROUTER: &str = "CCXPCT3YFLVANSF3AQMYCCZVGCMLTURAYQ6O6DYGQJMTKVYQL6NTOC2V";
const ADAPTER: &str = "CARH6IA4TA5QAJNQG4B4I7N4336JEBS3GYLPZSEBUCWSNYTDRC7L3AHT";
const USDC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const CIRCLE: &str = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";

#[contracttype]
#[derive(Clone, Debug)]
struct Quote {
    destination_domain: u32,
    max_fee: i128,
    min_finality_threshold: u32,
}

#[contracttype]
#[derive(Clone)]
struct Request {
    amount: i128,
    token: Address,
    destination: Map<Symbol, Val>,
    route: u32,
    destination_decimals: u32,
    min_destination_amount: i128,
}

#[contracttype]
#[derive(Clone)]
struct Mapping {
    local: Address,
    remote: BytesN<32>,
    revision: u32,
    local_decimals: u32,
    remote_decimals: u32,
}

fn scenario(
    f: &ScenarioFork<'_>,
    seed_local: bool,
    seed: &[u8],
    adapter_wasm: &[u8],
    router_wasm: &[u8],
    amounts: (i128, i128),
) {
    let (gross, budget) = amounts;
    let e = f.env();
    f.mock_all_auths();
    let adapter = f.contract(ADAPTER);
    let router = f.contract(ROUTER);
    let usdc = f.contract(USDC);
    let messenger = f.contract(CIRCLE);
    let user = f.local_account("sender");
    f.fund_local_account(&user, 1_000_000_000);
    f.invoke::<()>(&usdc, "trust", (user.clone(),));
    f.invoke::<()>(&usdc, "mint", (user.clone(), gross));
    let treasury = f.invoke::<Address>(&router, "treasury", ());
    let balance = |x: &Address| f.invoke::<i128>(&usdc, "balance", (x.clone(),));
    let balances = || {
        [
            balance(&user),
            balance(&treasury),
            balance(&adapter),
            balance(&router),
            f.invoke::<i128>(&usdc, "allowance", (adapter.clone(), messenger.clone())),
        ]
    };
    let before = balances();
    let chain = String::from_str(e, "sepolia");
    let mut to = [0x11u8; 32];
    to[..12].fill(0);
    let dest = BytesN::from_array(e, &to);
    let mut remote = [0; 32];
    remote[12..].copy_from_slice(&[
        0x1c, 0x7d, 0x4b, 0x19, 0x6c, 0xb0, 0xc7, 0xb0, 0x1d, 0x74, 0x3f, 0xbc, 0x61, 0x16, 0xa9,
        0x02, 0x37, 0x9c, 0x72, 0x38,
    ]);
    let token = BytesN::from_array(e, &remote);
    // The reference lane charges 30 bps. A fee change needs an explicit review.
    let fee = gross * 30 / 10_000;
    let net = gross - fee;

    // In the local control only, prepare adapter lane at revision 2 using main.
    // The comparison path below only reads the mapping.
    let configure = |revision: u32| {
        f.invoke::<()>(
            &adapter,
            "map_asset",
            (0u32, token.clone(), usdc.clone(), 7u32, 6u32, revision),
        )
    };
    if seed_local {
        f.replace_wasm(&adapter, seed);
        configure(1);
        configure(2);
    }
    let rh = f.replace_wasm(&router, router_wasm);
    let ah = f.replace_wasm(&adapter, adapter_wasm);
    let hex = |h: [u8; 32]| {
        h.iter()
            .map(|b| format!("{b:02x}"))
            .collect::<std::string::String>()
    };
    println!("router={} adapter={}", hex(rh), hex(ah));
    let mapping = || f.invoke::<Mapping>(&adapter, "mapping_for", (0u32, token.clone()));
    let initial = mapping();
    assert_eq!(initial.local, usdc);
    assert_eq!(initial.remote, token);
    assert_eq!((initial.local_decimals, initial.remote_decimals), (7, 6));
    let revision = initial.revision;
    assert!(revision > 0);
    if seed_local {
        assert_eq!(revision, 2);
    }
    println!("configured mapping revision {revision}");
    let mut destination = Map::<Symbol, Val>::new(e);
    destination.set(Symbol::new(e, "chain"), chain.clone().into_val(e));
    destination.set(Symbol::new(e, "address"), dest.clone().into_val(e));
    destination.set(Symbol::new(e, "mapping_revision"), revision.into_val(e));
    let request = Request {
        amount: gross,
        token: usdc.clone(),
        destination,
        route: 0,
        destination_decimals: 6,
        min_destination_amount: 0,
    };
    let send = || {
        f.invoke::<u64>(
            &router,
            "bridge_out_with_gas",
            (user.clone(), request.clone(), budget),
        )
    };
    let q: Quote = f.invoke(&adapter, "quote_dispatch", (chain.clone(), net));
    assert_eq!(q.destination_domain, 0);
    f.invoke::<()>(
        &adapter,
        "check_dispatch_revision",
        (
            router.clone(),
            usdc.clone(),
            net,
            chain.clone(),
            dest.clone(),
            revision,
            6u32,
            Some(budget),
        ),
    );
    let nonce = send();
    let mut circle = 0;
    let mut burned = 0i128;
    let mut accounted = 0;
    let events = e.events().all();
    for ev in events.events() {
        let ContractEventBody::V0(body) = &ev.body;
        let is = |x: &Address| {
            ev.contract_id.clone().map(ScAddress::Contract) == Some(ScAddress::from(x))
        };
        let topics: std::vec::Vec<_> = body
            .topics
            .iter()
            .filter_map(|s| {
                if let ScVal::Symbol(v) = s {
                    Some(v.to_string())
                } else {
                    None
                }
            })
            .collect();
        if is(&messenger) {
            if topics.iter().any(|x| x == "deposit_for_burn") {
                circle += 1;
                let data = Map::<Symbol, Val>::try_from_val(e, &body.data).unwrap();
                let field = |key: &str| data.get(Symbol::new(e, key)).unwrap();
                let amount = i128::try_from_val(e, &field("amount")).unwrap();
                let max_fee = i128::try_from_val(e, &field("max_fee")).unwrap();
                // Circle emits six decimals. Hyperion and Stellar USDC use seven.
                assert_eq!(amount * 10, net);
                assert_eq!(max_fee * 10, budget);
                assert_eq!(
                    u32::try_from_val(e, &field("destination_domain")).unwrap(),
                    0
                );
                assert_eq!(
                    BytesN::<32>::try_from_val(e, &field("mint_recipient")).unwrap(),
                    dest
                );
                let mut hook = [0u8; 32];
                hook[..12].copy_from_slice(b"cctp-forward");
                let actual = Bytes::try_from_val(e, &field("hook_data")).unwrap();
                assert_eq!(actual, Bytes::from_array(e, &hook));
                println!(
                    "Circle amount={amount} max_fee={max_fee} domain=0 recipient and hook match"
                );
            }
            println!("Circle event {topics:?}");
        }
        if is(&adapter) && topics.iter().any(|x| x == "cctp_fee_out") {
            let data = Map::<Symbol, Val>::try_from_val(e, &body.data).unwrap();
            accounted += 1;
            let reported_nonce = data.get(Symbol::new(e, "router_nonce")).unwrap();
            assert_eq!(u64::try_from_val(e, &reported_nonce).unwrap(), nonce);
            assert!(
                bool::try_from_val(e, &data.get(Symbol::new(e, "forwarding")).unwrap()).unwrap()
            );
            for (field, expected) in [
                ("source_debit", net),
                ("fee_budget", budget),
                ("burned", net),
                ("retained", 0),
            ] {
                let v = data.get(Symbol::new(e, field)).unwrap();
                let actual = i128::try_from_val(e, &v).unwrap();
                assert_eq!(actual, expected);
                println!("{field}={actual}");
            }
        }
        if is(&usdc) && topics.iter().any(|x| x == "burn") {
            let ScVal::I128(amount) = &body.data else {
                panic!("unexpected burn event")
            };
            assert_eq!(amount.hi, 0);
            burned += i128::from(amount.lo);
            println!("SAC burn {burned}");
        }
    }
    let after = balances();
    let mut delta = after;
    for i in 0..5 {
        delta[i] -= before[i];
    }
    assert_eq!(circle, 1);
    assert_eq!(accounted, 1);
    assert_eq!(burned, net);
    assert_eq!(delta, [-gross, fee, 0, 0, 0]);
    assert_eq!(after[4], 0);
    assert_eq!(mapping().revision, revision);
    println!("nonce={nonce} delta(user,treasury,adapter,router,allowance)={delta:?}");
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: std::vec::Vec<_> = std::env::args().skip(1).collect();
    let [path, mode, baseline, ..] = args.as_slice() else {
        return Err("usage: hyperion-cctp-replay SNAPSHOT (seed-local|configured) BASELINE_DIR [CANDIDATE_DIR ...]".into());
    };
    let seed_local = match mode.as_str() {
        "seed-local" => true,
        "configured" => false,
        _ => return Err("expected configured or seed-local".into()),
    };
    #[cfg(feature = "capture")]
    if args.len() != 3 || std::path::Path::new(path).exists() {
        return Err("capture needs a new snapshot path and only the baseline directory".into());
    }
    #[cfg(not(feature = "capture"))]
    if !std::path::Path::new(path).is_file() {
        return Err("offline replay requires an existing snapshot".into());
    }

    let seed = std::fs::read(format!("{baseline}/hyperion_adapter_cctp.wasm"))?;
    for dir in &args[2..] {
        let adapter = std::fs::read(format!("{dir}/hyperion_adapter_cctp.wasm"))?;
        let router = std::fs::read(format!("{dir}/hyperion_router.wasm"))?;
        #[cfg(feature = "capture")]
        let cases = [(3_000_000, 2_700_000)];
        #[cfg(not(feature = "capture"))]
        let cases = [(3_000_000, 2_700_000), (4_000_000, 1_000_000)];
        for amounts in cases {
            let run = testnet().cache(path);
            #[cfg(feature = "capture")]
            let run = run.refresh();
            #[cfg(not(feature = "capture"))]
            let run = run.offline();
            let out = run
                .run(|f| scenario(f, seed_local, &seed, &adapter, &router, amounts))
                .map_err(|err| format!("{dir}, gross and budget {amounts:?}: {err:?}"))?;
            let p = out.fixture().provenance();
            println!(
                "ledger {} protocol {} {}",
                p.ledger_sequence(),
                p.protocol_version(),
                p.ledger_hash()
            );
        }
    }
    Ok(())
}
