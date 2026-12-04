'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import DemoQr from '@/components/DemoQr';
import { useRequestRows } from '@/components/WalletLists';
import { useApp } from '@/lib/AppContext';
import { api, API_ENABLED } from '@/lib/api';
import { mapCoinRequest, mediaUrl } from '@/lib/dto';
import { pushListRow } from '@/lib/lists';
import { MAX_PDF_MB, mediaFromFile, pdfFromFile } from '@/lib/mediaFile';
import { IC } from '@/lib/icons';
import { uid } from '@/lib/utils';
import { CoinRequest } from '@/lib/types';

const PRESETS = [50, 100, 200, 500, 1000];
const CEILING = 10000;

type Method = 'bank' | 'qr';

const QR_PX = 640;

/** A picture a phone can keep: square, on white, so the code never lands on a dark page. */
const toPng = (source: CanvasImageSource) => new Promise<Blob>((resolve, reject) => {
  const canvas = document.createElement('canvas');
  canvas.width = QR_PX;
  canvas.height = QR_PX;
  const g = canvas.getContext('2d');
  if (!g) { reject(new Error('no canvas')); return; }
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, QR_PX, QR_PX);
  g.drawImage(source, 0, 0, QR_PX, QR_PX);
  canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('no blob'))), 'image/png');
});

const picture = (src: string, crossOrigin = false) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  if (crossOrigin) img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('unreadable'));
  img.src = src;
});

/**
 * The demo code is drawn in the page, so its own markup is the file. The copy carries
 * the size as an attribute: the 148px the reader sees comes from CSS the exported
 * picture never reads, and a width-less SVG is what taints some browsers' canvas.
 */
async function pngFromSvg(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(QR_PX));
  copy.setAttribute('height', String(QR_PX));
  copy.removeAttribute('class');
  const xml = new XMLSerializer().serializeToString(copy);
  return toPng(await picture(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`));
}

/**
 * The bank's QR is one picture the admin uploaded, so the bytes are fetched rather than
 * the pixels scraped off the screen: a cross-origin image taints a canvas, and the page's
 * own `/media/` door is the origin that draws freely.
 */
async function pngFromUrl(src: string) {
  const first = mediaUrl(src);
  try {
    const res = await fetch(first);
    if (!res.ok) throw new Error('refused');
    const url = URL.createObjectURL(await res.blob());
    try {
      return await toPng(await picture(url));
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return toPng(await picture(first, true));
  }
}

const saveFile = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

/**
 * Three steps: pick the coins, make the payment and copy the reference, then
 * attach the proof. The old single-page form put every field in one long
 * scroll, which on a phone meant the reference box was out of sight by the
 * time the keyboard opened. Breaking it into steps keeps each one short
 * enough that the next action is always on screen.
 */
export default function CoinPurchaseWizard() {
  const { db, me, t, setDb, merge, showToast, showConfirm, featureLock } = useApp();
  const walletOff = featureLock('wallet');
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [method, setMethod] = useState<Method>('bank');
  const [coins, setCoins] = useState(100);
  const [coinsText, setCoinsText] = useState('100');
  const [reference, setReference] = useState('');
  const [screenshot, setScreenshot] = useState('');
  const [pdf, setPdf] = useState('');
  const [pdfName, setPdfName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const { rows } = useRequestRows();
  const refInput = useRef<HTMLInputElement>(null);
  const qrRow = useRef<HTMLDivElement>(null);

  if (!me) return null;

  const price = db.settings.coinPrice;
  const floor = db.settings.minPurchase;
  const amount = coins * price;
  const waiting = rows.find(r => r.status === 'pending');
  const presets = PRESETS.filter(value => value >= floor);
  const choices = presets.length > 0 ? presets : [floor];

  const applyCoins = (value: number) => {
    setCoins(value);
    setCoinsText(String(value));
  };

  const settleCoins = () => {
    const picked = Math.round(Number(coinsText) || 0);
    applyCoins(Math.max(floor, Math.min(CEILING, picked)));
  };

  useEffect(() => {
    if (coins < floor) applyCoins(floor);
  }, [floor]); // eslint-disable-line react-hooks/exhaustive-deps

  // The QR page used to skip the scroll-into-view the bank page did, because
  // the QR image pushed the reference field below the fold and the browser
  // did not auto-scroll it back. Focusing the ref input on step 2 arrival
  // is the one scroll that works on every phone keyboard.
  useEffect(() => {
    if (step === 1) {
      setTimeout(() => refInput.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
    }
  }, [step]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(t('linkCopied'));
    } catch {
      showToast(value);
    }
  };

  /**
   * The code has to leave the page to be scanned by a banking app, and a picture on a
   * screen is not that: the QR goes out as a PNG the phone keeps in its own gallery.
   */
  const saveQr = async () => {
    if (saving) return;
    const row = qrRow.current;
    const svg = row?.querySelector('svg');
    const img = row?.querySelector('img');
    if (!svg && !img) return;
    setSaving(true);
    try {
      const png = svg ? await pngFromSvg(svg as SVGSVGElement) : await pngFromUrl((img as HTMLImageElement).src);
      saveFile(png, 'exposing-payment-qr.png');
      showToast(t('qrSaved'));
    } catch {
      showToast(t('qrSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const pickScreenshot = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      setScreenshot((await mediaFromFile(file)).src || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('e_type'));
    } finally {
      setBusy(false);
    }
  };

  const pickPdf = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      setPdf(await pdfFromFile(file));
      setPdfName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('e_type'));
    } finally {
      setBusy(false);
    }
  };

  const toRequests = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setTimeout(() => router.push('/wallet/requests'), 0);
  };

  const send = async () => {
    if (API_ENABLED) {
      setBusy(true);
      try {
        const row = await api.post<any>('/api/wallet/requests/', {
          coins, amount, method, reference: reference.trim(), screenshot_url: screenshot || '',
          pdf_url: pdf || '',
        });
        const saved = mapCoinRequest(row);
        merge({ coinRequests: [saved] });
        pushListRow('coin-requests', undefined, saved.id);
        showToast(t('requestSent'));
        toRequests();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The request could not be sent.');
        setBusy(false);
      }
      return;
    }
    const request: CoinRequest = {
      id: uid(), uid: me.id, coins, amount, method,
      reference: reference.trim(), screenshot: screenshot || undefined, pdf: pdf || undefined,
      ts: Date.now(), status: 'pending',
    };
    setDb(prev => ({ ...prev, coinRequests: [request, ...prev.coinRequests] }));
    showToast(t('requestSent'));
    toRequests();
  };

  const submit = () => {
    if (busy) return;
    if (walletOff) { showToast(walletOff.msg); return; }
    if (!reference.trim()) { setError(t('referenceNeeded')); return; }
    if (waiting) {
      showToast(waiting.proofAsked ? t('coinProofFirst') : t('coinWaiting'));
      return;
    }
    showConfirm(t('coinSendConfirm', { n: coins, a: amount }), () => { void send(); });
  };

  const canAdvance = () => {
    if (step === 0) {
      const picked = Math.round(Number(coinsText) || 0);
      return picked >= floor && picked <= CEILING;
    }
    if (step === 1) return reference.trim().length > 0;
    return true;
  };

  const goNext = () => {
    setError('');
    if (step === 0) {
      settleCoins();
      setStep(1);
    } else if (step === 1) {
      if (!reference.trim()) { setError(t('referenceNeeded')); return; }
      setStep(2);
    }
  };

  const goBack = () => {
    setError('');
    if (step > 0) setStep(step - 1);
  };

  const stepLabels = [t('stepCoins'), t('stepPayment'), t('stepProof')];

  return (
    <div className="cpw">
      <div className="cpw-steps" role="group" aria-label="Progress">
        {stepLabels.map((label, i) => (
          <div key={i} className={`cpw-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}>
            <span className="cpw-dot">{i < step ? IC.check : i + 1}</span>
            <span className="cpw-lbl">{label}</span>
          </div>
        ))}
        <div className="cpw-bar"><div className="cpw-fill" style={{ width: `${(step / 2) * 100}%` }} /></div>
      </div>

      <div className="cpw-method-toggle" role="tablist" aria-label={t('chooseMethod')}>
        <button type="button" role="tab" aria-selected={method === 'bank'} className={`cpw-mtab ${method === 'bank' ? 'on' : ''}`} onClick={() => setMethod('bank')}>{t('bankTransfer')}</button>
        <button type="button" role="tab" aria-selected={method === 'qr'} className={`cpw-mtab ${method === 'qr' ? 'on' : ''}`} onClick={() => setMethod('qr')}>{t('qrPay')}</button>
      </div>

      {step === 0 && (
        <div className="cpw-panel">
          <span className="wallet-label">{t('chooseCoins')}</span>
          <div className="wallet-amounts">
            {choices.map(value => (
              <button key={value} type="button" className={`wallet-amount ${coins === value ? 'on' : ''}`} onClick={() => applyCoins(value)}>{value}</button>
            ))}
          </div>
          <label className="wallet-inline">
            <span>{t('coins')}</span>
            <input type="number" min={floor} max={CEILING} step={10} value={coinsText}
              onChange={e => {
                const raw = e.target.value;
                const n = Math.round(Number(raw));
                setCoinsText(raw);
                setError('');
                if (raw !== '' && Number.isFinite(n) && n >= floor && n <= CEILING) setCoins(n);
              }}
              onBlur={settleCoins}
              aria-label={t('chooseCoins')}
            />
          </label>
          <div className="wallet-line">
            <span>{t('coinRate', { n: price })}</span>
            <b>NPR {amount.toLocaleString('en-US')}</b>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="cpw-panel">
          {method === 'bank' ? (
            <dl className="wallet-bank">
              <div><dt>{t('bankTransfer')}</dt><dd>{db.settings.bankName}</dd></div>
              <div>
                <dt>{t('accountNumber')}</dt>
                <dd>
                  <span className="wallet-mono">{db.settings.bankAccount}</span>
                  <button type="button" className="wallet-copy" onClick={() => void copy(db.settings.bankAccount)}>{IC.share}{t('copy')}</button>
                </dd>
              </div>
              <div><dt>{t('accountHolder')}</dt><dd>{db.settings.bankHolder}</dd></div>
              <div><dt>{t('amount')}</dt><dd className="wallet-mono">NPR {amount.toLocaleString('en-US')}</dd></div>
            </dl>
          ) : db.settings.qrImage ? (
            <div className="wallet-qr-row" ref={qrRow}>
              <img src={db.settings.qrImage} alt={t('qrPay')} className="wallet-qr" />
              <div className="wallet-qr-copy">
                <b>{t('qrPay')}</b>
                <p className="wallet-hint">{t('scanHint')}</p>
                <p className="wallet-hint wallet-mono">NPR {amount.toLocaleString('en-US')}</p>
                <button type="button" className="wallet-copy" onClick={() => void saveQr()} disabled={saving} aria-busy={saving}>
                  {IC.download}{t('saveQr')}
                </button>
              </div>
            </div>
          ) : (
            <div className="wallet-qr-row" ref={qrRow}>
              <DemoQr seed={`exposing-pay-${me.id}-${coins}`} />
              <div className="wallet-qr-copy">
                <b>{t('demoQr')}</b>
                <p className="wallet-hint">{t('scanHint')}</p>
                <p className="wallet-hint wallet-mono">NPR {amount.toLocaleString('en-US')}</p>
                <button type="button" className="wallet-copy" onClick={() => void saveQr()} disabled={saving} aria-busy={saving}>
                  {IC.download}{t('saveQr')}
                </button>
              </div>
            </div>
          )}
          <label className="field cpw-ref">
            <span>{t('reference')}</span>
            <input ref={refInput} type="text" value={reference} maxLength={60} placeholder="TXN-00000" autoComplete="off"
              onChange={e => { setReference(e.target.value); setError(''); }} />
          </label>
        </div>
      )}

      {step === 2 && (
        <div className="cpw-panel">
          <div className="cpw-summary">
            <span>{coins} {t('coins')}</span>
            <span>NPR {amount.toLocaleString('en-US')}</span>
            <span>{method === 'bank' ? t('bankTransfer') : t('qrPay')}</span>
          </div>
          <label className="wallet-shot">
            <span>{t('screenshot')} ({t('optional')})</span>
            <input type="file" accept="image/jpeg,image/png,image/webp"
              onChange={e => { void pickScreenshot(e.target.files?.[0]); e.target.value = ''; }} />
            {screenshot && <img src={screenshot} alt={t('screenshot')} className="wallet-shot-preview" />}
          </label>
          <div className="wallet-shot">
            <span>{t('paymentPdf')} ({t('optional')})</span>
            <input type="file" accept="application/pdf"
              onChange={e => { void pickPdf(e.target.files?.[0]); e.target.value = ''; }} />
            <p className="wallet-hint">{t('pdfHint', { n: MAX_PDF_MB })}</p>
            {pdf && (
              <p className="wallet-file" data-pdf-chip>
                {IC.pdf}
                <span title={pdfName}>{pdfName}</span>
                <button type="button" className="wallet-file-x" onClick={() => { setPdf(''); setPdfName(''); }}>
                  {IC.x}<span>{t('remove')}</span>
                </button>
              </p>
            )}
          </div>
        </div>
      )}

      {error && <p className="wallet-error">{error}</p>}
      {walletOff && <p className="feature-off-note">{walletOff.msg}</p>}

      <div className="cpw-nav">
        {step > 0 && <button type="button" className="cpw-back" onClick={goBack}>{t('backBtn')}</button>}
        {step < 2 ? (
          <button type="button" className="wallet-submit" onClick={goNext} disabled={!canAdvance()}>
            {t('continueBtn')}
          </button>
        ) : (
          <button type="button" className={`wallet-submit${walletOff ? ' f-off' : ''}`} disabled={busy} onClick={submit} {...(walletOff ? walletOff.props : {})}>
            {t('submitRequest')}
          </button>
        )}
      </div>
    </div>
  );
}
