import { useEffect, useState, type FormEvent } from 'react'
import { Button } from './ui/Button'

import { call } from '../lib/api'
import { Field } from './ui/Field'
import { Select } from './ui/Select'

interface TokenSummary {
  id: string
  name: string
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
}
interface CreatedToken extends TokenSummary {
  secret: string
}
const tokenPath = '/api/personal-api-tokens'
const expiryOptions = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: 'never', label: 'No expiration' },
]
const dateLabel = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))

export function PersonalApiTokens() {
  const [open, setOpen] = useState(false);
  return open ? <PersonalApiTokenManager /> : (
    <article className="panel integration-card personal-api-tokens">
      <h3>Personal API tokens</h3>
      <p>Give a personal agent read-only access to your training history and progress.</p>
      <div className="personal-token-actions">
        <Button onClick={() => setOpen(true)}>Manage tokens</Button>
      </div>
    </article>
  );
}

function PersonalApiTokenManager() {
  const [tokens, setTokens] = useState<TokenSummary[] | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState('90')
  const [created, setCreated] = useState<CreatedToken | null>(null)
  const [busy, setBusy] = useState(false)
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [specificationStatus, setSpecificationStatus] = useState('')
  const specificationPath = '/api/personal-api/openapi.json'

  async function copySpecificationUrl() {
    try {
      await navigator.clipboard.writeText(new URL(specificationPath, window.location.href).href)
      setSpecificationStatus('Specification URL copied.')
    } catch {
      setSpecificationStatus('Open the specification and copy the URL from the address bar.')
    }
  }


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
    setNotice('')
    const input = { name: name.trim(), expiresInDays: expiry === 'never' ? null : Number(expiry) }
    try {
      const token = await call<CreatedToken>(tokenPath, 'POST', input)
      const { secret, ...summary } = token
      setTokens(current => [summary, ...(current ?? [])])
      setCreated({ ...summary, secret })
      setName('')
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
    setNotice('')
    try {
      const path = tokenPath + '/' + id
      await call<void>(path, 'DELETE')
      setTokens(current => current?.filter(token => token.id !== id) ?? [])
      setCreated(current => current?.id === id ? null : current)
      setPendingRevoke(null)
      setNotice('Token revoked.')
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : 'Could not revoke the token.')
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created.secret)
      setNotice('Token copied.')
    } catch {
      setNotice('Select and copy the token from the field.')
    }
  }

  return (
    <article className="panel integration-card personal-api-tokens">
      <h3>Personal API tokens</h3>
      <p>Give a personal agent read-only access to your training history and progress.</p>
      <div className="personal-token-actions">
        <a href={specificationPath} target="_blank" rel="noreferrer">Agent API specification</a>
        <Button onClick={() => void copySpecificationUrl()}>Copy specification URL</Button>
      </div>
      {specificationStatus && <p role="status">{specificationStatus}</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {tokens === null && !error && <p role="status">Loading tokens…</p>}
      {tokens === null && error && <Button onClick={() => { setError(''); setLoadAttempt(value => value + 1) }}>Retry</Button>}
      {tokens?.length === 0 && <p>No active tokens.</p>}
      {tokens && tokens.length > 0 && <ul className="personal-token-list" aria-label="Active tokens">
        {tokens.map(token => <li key={token.id} className="personal-token-row">
          <div className="personal-token-meta">
            <strong>{token.name}</strong>
            <div>Read only</div>
            <div>{token.expiresAt ? 'Expires ' + dateLabel(token.expiresAt) : 'No expiration'} · {token.lastUsedAt ? 'Used ' + dateLabel(token.lastUsedAt) : 'Never used'}</div>
          </div>
          {pendingRevoke === token.id ? (
            <div className="personal-token-actions">
              <Button disabled={busy} onClick={() => setPendingRevoke(null)}>Cancel</Button>
              <Button variant="destructive" disabled={busy} onClick={() => void revoke(token.id)} aria-label={'Confirm revoke ' + token.name}>Confirm revoke</Button>
            </div>
          ) : (
            <Button variant="destructive" disabled={busy || pendingRevoke !== null} onClick={() => setPendingRevoke(token.id)} aria-label={'Revoke ' + token.name}>Revoke</Button>
          )}
        </li>)}
      </ul>}
      {created ? (
        <div className="personal-token-content">
          <p>Copy this token into your agent’s credential store. It is only shown once.</p>
          <Field label="New personal API token" value={created.secret} readOnly spellCheck={false} onFocus={event => event.currentTarget.select()} />
          <div className="personal-token-actions">
            <Button onClick={() => { setCreated(null); setNotice('') }}>Done</Button>
            <Button variant="primary" onClick={() => void copy()}>Copy token</Button>
          </div>
        </div>
      ) : tokens !== null && (
        <form onSubmit={create} className="personal-token-content">
          <Field label="Token name" value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="Muse" required />
          <Select label="Expiration" value={expiry} onChange={setExpiry} options={expiryOptions} />
          <div className="personal-token-actions">
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Create token</Button>
          </div>
        </form>
      )}
    </article>
  )
}
