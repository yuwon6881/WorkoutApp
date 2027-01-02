import { useEffect, useState, type FormEvent } from 'react'
import { Check, CheckCircle2, Copy, KeyRound, Plus } from 'lucide-react'
import { Button } from './ui/Button'
import { CardFeedback } from './ui/CardFeedback'
import { Field } from './ui/Field'
import { Select } from './ui/Select'
import { SettingRow } from './ui/SettingRow'
import { SettingRowsSkeleton } from './ui/SkeletonText'
import { Switch } from './ui/Switch'
import { call } from '../lib/api'
import { useHoldUpdate } from '../lib/updateHold'

interface TokenSummary {
  id: string
  name: string
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  canCreatePrograms: boolean
}
interface CreatedToken extends TokenSummary {
  secret: string
}
const tokenPath = '/api/personal-api-tokens'
const specificationPath = '/api/personal-api/openapi.json'
const expiryOptions = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: 'never', label: 'Never' },
]
const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))

export function PersonalApiTokens() {
  const [open, setOpen] = useState(false)
  return (
    <article className="panel integration-card personal-api-tokens" aria-labelledby="personal-api-tokens-title">
      <header className="integration-card-header">
        <span className="integration-logo" aria-hidden="true"><KeyRound size={20} /></span>
        <div className="integration-card-title">
          <h3 id="personal-api-tokens-title">Personal API tokens</h3>
          <span>Let your own AI agent read your training, and create programs if you allow it.</span>
        </div>
      </header>
      <section className="personal-token-guide" aria-labelledby="add-from-pdf-title">
        <h4 id="add-from-pdf-title">Add a program from a PDF</h4>
        <ol>
          <li>Create a token with <strong>Allow creating programs</strong> on.</li>
          <li>Give your AI agent the token and the API specification link.</li>
          <li>Send it the PDF, spreadsheet or photo. It asks about anything unclear, then adds the program to your library.</li>
        </ol>
      </section>
      {open ? <PersonalApiTokenManager /> : (
        <div className="integration-actions">
          <Button onClick={() => setOpen(true)}>Manage tokens</Button>
        </div>
      )}
    </article>
  )
}

function PersonalApiTokenManager() {
  const [tokens, setTokens] = useState<TokenSummary[] | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState('90')
  const [canCreatePrograms, setCanCreatePrograms] = useState(false)
  const [composing, setComposing] = useState(false)
  const [created, setCreated] = useState<CreatedToken | null>(null)
  const [busy, setBusy] = useState(false)
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    call<TokenSummary[]>(tokenPath, 'GET', undefined, controller.signal)
      .then(list => { if (!controller.signal.aborted) setTokens(list) })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load personal API tokens.') })
    return () => controller.abort()
  }, [loadAttempt])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    const input = { name: name.trim(), expiresInDays: expiry === 'never' ? null : Number(expiry), canCreatePrograms }
    try {
      const token = await call<CreatedToken>(tokenPath, 'POST', input)
      const { secret, ...summary } = token
      setTokens(current => [summary, ...(current ?? [])])
      setCreated({ ...summary, secret })
      setName('')
      setCanCreatePrograms(false)
      setComposing(false)
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : 'Could not create the token.')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await call<void>(tokenPath + '/' + id, 'DELETE')
      setTokens(current => current?.filter(token => token.id !== id) ?? [])
      setCreated(current => current?.id === id ? null : current)
      setPendingRevoke(null)
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : 'Could not revoke the token.')
    } finally {
      setBusy(false)
    }
  }

  const showForm = tokens !== null && !created && (composing || tokens.length === 0)
  // The secret is shown once, and a name being typed is kept nowhere else.
  useHoldUpdate(created !== null || (showForm && name !== ''))

  return (
    <div className="personal-token-content">
      {error && <CardFeedback title="Personal API tokens" message={error} action={tokens === null ? { label: 'Try again', onClick: () => { setError(''); setLoadAttempt(value => value + 1) } } : undefined} />}
      {tokens === null && !error && <SettingRowsSkeleton rows={1} label="Loading tokens" />}
      {created && (
        <section className="personal-token-created" aria-labelledby="created-token-title">
          <div className="personal-token-created-head">
            <CheckCircle2 size={20} aria-hidden="true" />
            <div>
              <h4 id="created-token-title">“{created.name}” is ready</h4>
              <p>Copy it now. It is shown only once.{created.canCreatePrograms && ' Give your AI agent the token and the link, then send it your program.'}</p>
            </div>
          </div>
          <CopyField label="Token" value={created.secret} />
          <CopyField label="API specification link" value={new URL(specificationPath, window.location.href).href} />
          <div className="personal-token-actions">
            <Button variant="primary" onClick={() => setCreated(null)}>Done</Button>
          </div>
        </section>
      )}
      {tokens && tokens.length > 0 && <ul className="personal-token-list" aria-label="Active tokens">
        {tokens.map(token => <li key={token.id} className="personal-token-row">
          <div className="personal-token-meta">
            <div className="personal-token-name">
              <strong>{token.name}</strong>
              <span className="personal-token-access">{token.canCreatePrograms ? 'Can create programs' : 'Read only'}</span>
            </div>
            <span>{token.expiresAt ? 'Expires ' + dateLabel(token.expiresAt) : 'Never expires'} · {token.lastUsedAt ? 'Last used ' + dateLabel(token.lastUsedAt) : 'Not used yet'}</span>
          </div>
          {pendingRevoke === token.id ? (
            <div className="personal-token-actions">
              <Button disabled={busy} onClick={() => setPendingRevoke(null)}>Keep</Button>
              <Button variant="destructive" disabled={busy} onClick={() => void revoke(token.id)} aria-label={'Confirm revoke ' + token.name}>Revoke</Button>
            </div>
          ) : (
            <Button disabled={busy || pendingRevoke !== null} onClick={() => setPendingRevoke(token.id)} aria-label={'Revoke ' + token.name}>Revoke</Button>
          )}
        </li>)}
      </ul>}
      {showForm && (
        <form onSubmit={create} autoComplete="off" className="personal-token-form" aria-label="New token">
          <div className="personal-token-fields">
            <Field label="Token name" value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="e.g. Muse" autoComplete="off" required />
            <label className="field"><span>Expires after</span><Select label="Expires after" value={expiry} onChange={setExpiry} options={expiryOptions} /></label>
          </div>
          <SettingRow label="Allow creating programs" descriptionId="token-can-create"
            description="The agent can add programs and custom exercises to your library. It can never start, change or delete anything.">
            <Switch label="Allow creating programs" describedBy="token-can-create" checked={canCreatePrograms} onChange={setCanCreatePrograms} />
          </SettingRow>
          <div className="personal-token-actions">
            {tokens.length > 0 && <Button onClick={() => { setComposing(false); setCanCreatePrograms(false) }}>Cancel</Button>}
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Create token</Button>
          </div>
        </form>
      )}
      {tokens && tokens.length > 0 && !showForm && !created && (
        <div className="personal-token-actions">
          <Button onClick={() => setComposing(true)}><Plus size={16} aria-hidden="true" /> New token</Button>
        </div>
      )}
    </div>
  )
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [state])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <div className="personal-token-copy">
      <Field label={label} value={value} readOnly spellCheck={false} onFocus={event => event.currentTarget.select()} />
      <Button className="personal-token-copy-button" aria-label={'Copy ' + label.toLowerCase()} onClick={() => void copy()}>
        {state === 'copied' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      </Button>
      <span className="personal-token-copy-status" role="status">
        {state === 'copied' ? label + ' copied.' : state === 'failed' ? 'Copying is blocked here. Select the text and copy it yourself.' : ''}
      </span>
    </div>
  )
}
