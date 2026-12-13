//! v1: tag | request (32) | credit wallet (32) | amount LE | minimum LE.
//! A receipt PDA can only be created once. The configured SPL account must
//! independently match the vault pinned by every credit verifier.
#![allow(unexpected_cfgs, deprecated)]
use solana_program::{
    account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, instruction::{AccountMeta, Instruction},
    program::{invoke, invoke_signed}, program_error::ProgramError as E, pubkey::Pubkey,
    rent::Rent, system_instruction, system_program, sysvar::Sysvar,
};

entrypoint!(process);
const SPL: Pubkey = solana_program::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

fn parse(data: &[u8]) -> Result<(u64,u64), E> {
    if data.len()!=81 || data[0]!=1 || data[1..33]==[0;32] || data[33..65]==[0;32] {
        return Err(E::InvalidInstructionData);
    }
    let amount=u64::from_le_bytes(data[65..73].try_into().unwrap());
    let min=u64::from_le_bytes(data[73..81].try_into().unwrap());
    if min==0 || min>amount { return Err(E::InvalidArgument); }
    Ok((amount,min))
}

fn balance(account: &AccountInfo, mint: &Pubkey) -> Result<u64,E> {
    let d=account.try_borrow_data()?;
    if account.owner!=&SPL || d.len()!=165 || &d[..32]!=mint.as_ref() || d[108]!=1 {
        return Err(E::InvalidAccountData);
    }
    Ok(u64::from_le_bytes(d[64..72].try_into().unwrap()))
}

pub fn process(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (amount,min)=parse(data)?;
    let [payer,source,mint,vault,receipt,token,system]=accounts else { return Err(E::NotEnoughAccountKeys) };
    if !payer.is_signer { return Err(E::MissingRequiredSignature); }
    if token.key!=&SPL || mint.owner!=&SPL || system.key!=&system_program::id() {
        return Err(E::IncorrectProgramId);
    }
    if source.key==vault.key || balance(source,mint.key)?<amount ||
       &source.try_borrow_data()?[32..64]!=payer.key.as_ref() { return Err(E::InvalidArgument); }
    let before=balance(vault,mint.key)?;
    let decimals=*mint.try_borrow_data()?.get(44).ok_or(E::InvalidAccountData)?;
    let request=&data[1..33];
    let (key,bump)=Pubkey::find_program_address(&[b"charge",payer.key.as_ref(),request],program);
    if receipt.key!=&key {return Err(E::InvalidSeeds);}
    if receipt.owner!=system.key || !receipt.data_is_empty() {return Err(E::AccountAlreadyInitialized);}
    let seeds:&[&[u8]]=&[b"charge",payer.key.as_ref(),request,&[bump]];
    // Allocate even if a third party previously sent lamports to this PDA.
    let rent=Rent::get()?.minimum_balance(177).saturating_sub(receipt.lamports());
    if rent>0 {
        invoke(&system_instruction::transfer(payer.key,&key,rent), &[payer.clone(),receipt.clone(),system.clone()])?;
    }
    invoke_signed(&system_instruction::allocate(&key,177), &[receipt.clone(),system.clone()], &[seeds])?;
    invoke_signed(&system_instruction::assign(&key,program), &[receipt.clone(),system.clone()], &[seeds])?;
    let ix=Instruction {program_id:SPL,accounts:vec![
        AccountMeta::new(*source.key,false),AccountMeta::new_readonly(*mint.key,false),
        AccountMeta::new(*vault.key,false),AccountMeta::new_readonly(*payer.key,true)],
        data:[&[12u8][..],&amount.to_le_bytes(),&[decimals]].concat()};
    invoke(&ix,&[source.clone(),mint.clone(),vault.clone(),payer.clone(),token.clone()])?;
    let received=balance(vault,mint.key)?.checked_sub(before).ok_or(E::InvalidArgument)?;
    if received<min || received!=amount {return Err(E::InvalidArgument);}
    let mut out=receipt.try_borrow_mut_data()?;
    out[..81].copy_from_slice(data);
    out[81..113].copy_from_slice(payer.key.as_ref());
    out[113..145].copy_from_slice(mint.key.as_ref());
    out[145..].copy_from_slice(vault.key.as_ref());
    Ok(())
}

#[test]
fn input_limits() {
    let mut data=[1;81];
    assert!(parse(&data).is_ok());
    data[73]=2;
    assert!(parse(&data).is_err());
    data[73..].fill(0);
    assert!(parse(&data).is_err());
    for n in 0..81 {assert!(parse(&data[..n]).is_err());}
}
