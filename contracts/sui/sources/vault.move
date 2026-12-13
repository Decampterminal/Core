module afterbell::vault;

use sui::balance::Balance;
use sui::coin::Coin;
use sui::table::{Self, Table};
use sui::event;

const EOperator: u64 = 1;
const EAmount: u64 = 2;
const EDuplicate: u64 = 3;

/// Pin the shared object ID, package and canonical WAL type in the room policy.
public struct Vault<phantom T> has key {
    id: UID,
    operator: address,
    per_credit: u64,
    used: Table<address, ID>,
}

/// An immutable allocation. No administrator withdrawal or re-use.
public struct Reserve<phantom T> has key {
    id: UID,
    vault: ID,
    deposit: address,
    wallet: address,
    quantity: u64,
    funds: Balance<T>,
}

public struct Locked<phantom T> has copy, drop {
    vault: ID, reserve: ID, deposit: address, wallet: address, quantity: u64, amount: u64,
}

public fun create<T>(per_credit: u64, ctx: &mut TxContext) {
    assert!(per_credit > 0, EAmount);
    transfer::share_object(Vault<T> {
        id: object::new(ctx), operator: ctx.sender(), per_credit, used: table::new(ctx),
    });
}

public fun lock<T>(
    vault: &mut Vault<T>, deposit: address, wallet: address, quantity: u64,
    payment: Coin<T>, ctx: &mut TxContext,
) {
    assert!(ctx.sender() == vault.operator, EOperator);
    assert!(!vault.used.contains(deposit), EDuplicate);
    let amount = payment.value();
    assert!(deposit != @0x0 && wallet != @0x0 && quantity > 0 &&
        amount == quantity * vault.per_credit, EAmount);
    let reserve = Reserve<T> {
        id: object::new(ctx), vault: object::id(vault), deposit, wallet, quantity,
        funds: payment.into_balance(),
    };
    let id = object::id(&reserve);
    vault.used.add(deposit, id);
    event::emit(Locked<T> {
        vault: object::id(vault), reserve: id, deposit, wallet, quantity, amount,
    });
    transfer::freeze_object(reserve);
}

#[test_only]
public struct TEST has drop {}

#[test_only]
fun scenario(price: u64, amount: u64, sender: address, repeat: bool) {
    use sui::test_scenario as ts;
    let mut s = ts::begin(@0x1);
    create<TEST>(price, s.ctx());
    s.next_tx(sender);
    let mut vault = s.take_shared<Vault<TEST>>();
    lock(&mut vault, @0x2, @0x3, 2, sui::coin::mint_for_testing(amount, s.ctx()), s.ctx());
    assert!(vault.used.contains(@0x2), 99);
    if (repeat) {
        lock(&mut vault, @0x2, @0x3, 2, sui::coin::mint_for_testing(amount, s.ctx()), s.ctx());
    };
    ts::return_shared(vault);
    s.end();
}
#[test]
fun funded() { scenario(10, 20, @0x1, false) }
#[test, expected_failure(abort_code = EAmount)]
fun insufficient() { scenario(10, 19, @0x1, false) }
#[test, expected_failure(abort_code = EDuplicate)]
fun duplicate() { scenario(10, 20, @0x1, true) }
#[test, expected_failure(abort_code = EOperator)]
fun unauthorized() { scenario(10, 20, @0x4, false) }
