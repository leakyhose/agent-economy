// The records: the order book and the last trades, the bank's loans, and the transactions that
// settled all of it on Solana.
import React from 'react';
import { cap, coins, plural } from '../words.js';
import { getSettled } from '../store.js';
import { NETWORK } from './measures.js';
import { MarketTable } from './Panels.jsx';
import Blob from './Blob.jsx';

const Who = ({ s, name, onPick }) => { const a = s.agents.find(x => x.name === name); return a ? <span className="with"><Blob agent={a} size={20} /><button className="link" onClick={() => onPick(a.id)}>{name}</button></span> : name; };

export function Market({ s, onPick }) {
  const { ladder, trades } = s.market;
  if (!ladder.length) return <p className="empty">No trades yet</p>;
  return <div className="records">
    <div className="record"><h2>Order book, round {s.round}</h2><MarketTable ladder={ladder} /></div>
    <div className="record"><h2>Latest purchases</h2>
      <table><thead><tr><th>Buyer</th><th className="t">Bought</th><th>Price</th><th>Round</th></tr></thead>
        <tbody>{trades.map((t, i) => <tr key={i}><td><Who s={s} name={t.name} onPick={onPick} /></td><td className="t">{t.qty} {t.qty === 1 ? t.good.replace(/s$/, '') : t.good}</td><td>{coins(t.price)}</td><td>{t.round}</td></tr>)}</tbody></table></div>
  </div>;
}

const KIND = { borrow: 'Borrowed', repay: 'Repaid', collected: 'Repaid when due', foreclosed: 'Lost the pledge' };
export function Loans({ s, onPick }) {
  const owing = s.agents.filter(a => a.debt > 0).sort((a, b) => b.debt - a.debt);
  if (!s.bankFeed.length && !owing.length) return <p className="empty">No loans yet</p>;
  return <div className="records">
    <div className="record"><h2>{owing.length ? `${plural(owing.length, 'villager')} ${owing.length === 1 ? 'owes' : 'owe'} the bank ${coins(s.bank.debt)} coins` : 'Nobody owes the bank'}</h2>
      {owing.length > 0 && <table><thead><tr><th>Villager</th><th>Owes</th><th>Due in</th></tr></thead>
        <tbody>{owing.map(a => <tr key={a.id}><td><Who s={s} name={a.name} onPick={onPick} /></td><td>{coins(a.debt)}</td><td>{a.dueIn > 0 ? plural(a.dueIn, 'round') : 'Due now'}</td></tr>)}</tbody></table>}</div>
    <div className="record"><h2>Latest at the bank</h2>
      <table><thead><tr><th>Villager</th><th className="t">Loan</th><th>Coins</th><th>Round</th></tr></thead>
        <tbody>{s.bankFeed.map((f, i) => <tr key={i}><td><Who s={s} name={f.name} onPick={onPick} /></td><td className="t">{f.ok ? KIND[f.kind] ?? cap(f.kind) : 'Refused'}</td><td>{coins(f.amount)}</td><td>{f.round}</td></tr>)}</tbody></table></div>
  </div>;
}

// A village runs on its own validator. The explorer can only read that from the machine it is
// on, so anywhere else a signature is shown as it is rather than as a link that finds nothing.
const own = url => /cluster=custom/.test(url), reachable = url => !own(url) || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export function Solana({ s }) {
  const { explorer: url, ledger, program, mint, transactions } = s.chain, rows = getSettled();
  const Key = ({ to, id }) => reachable(url) ? <a className="link" href={url.replace(/address\/[^?]+/, `${to}/${id}`)} target="_blank" rel="noreferrer">{id}</a> : <code>{id}</code>;
  return <div className="records solana">
    <div className="record"><h2>{transactions.toLocaleString('en')} transactions</h2>
      <p>Every trade, payment and loan in the village is settled by one Solana program, which holds every coin and good. It runs on {own(url) ? NETWORK : 'Solana'}.</p>
      <dl><dt>Program</dt><dd><Key to="address" id={program} /></dd><dt>Ledger</dt><dd><Key to="address" id={ledger} /></dd><dt>Coin</dt><dd><Key to="address" id={mint} /></dd></dl></div>
    <div className="record"><h2>Latest transactions</h2>
      {rows.length ? <table><thead><tr><th>Settled</th><th className="t">Signature</th><th>Round</th></tr></thead>
        <tbody>{rows.map(t => <tr key={t.sig}><td>{cap(t.what).replace(' · ', ', ')}</td><td className="t"><Key to="tx" id={t.sig} /></td><td>{t.round}</td></tr>)}</tbody></table>
        : <p>None yet</p>}</div>
  </div>;
}
