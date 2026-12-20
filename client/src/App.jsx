import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import './App.css'
import Editor from '@monaco-editor/react'
import JSZip from 'jszip'

const AGENT_ORDER = ['Planner', 'Coder', 'Tester', 'Fixer']

function buildPreview(files) {
  const safeFiles = Array.isArray(files) ? files : []
  const byName = Object.fromEntries(safeFiles.map((f) => [f.name, f.content || '']))
  let html = byName['index.html'] || ''
  const css = byName['style.css'] || ''
  const js = byName['script.js'] || ''

  html = html.replace(/<link[^>]*style\.css[^>]*>/i, `<style>${css}</style>`)
  html = html.replace(/<script[^>]*script\.js[^>]*><\/script>/i, `<script>${js}<\/script>`)
  return html
}

function normalizeResult(raw, fallbackName = 'Saved project') {
  const plan = raw?.plan || {}
  return {
    ...raw,
    requirement: raw?.requirement || '',
    plan: {
      appName: plan.appName || fallbackName,
      summary: plan.summary || '',
      features: Array.isArray(plan.features) ? plan.features : [],
      acceptanceCriteria: Array.isArray(plan.acceptanceCriteria) ? plan.acceptanceCriteria : [],
    },
    files: Array.isArray(raw?.files) ? raw.files : [],
    testReport: {
      passed: Boolean(raw?.testReport?.passed),
      checks: Array.isArray(raw?.testReport?.checks) ? raw.testReport.checks : [],
      failures: Array.isArray(raw?.testReport?.failures) ? raw.testReport.failures : [],
    },
    agents: Array.isArray(raw?.agents) ? raw.agents : [],
    apiCalls: raw?.apiCalls || 0,
    fixAttempts: raw?.fixAttempts || 0,
  }
}

function App() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [user, setUser] = useState(null)
  const [message, setMessage] = useState('')
  const [recovery, setRecovery] = useState(false)

  const [requirement, setRequirement] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [activeFile, setActiveFile] = useState('index.html')
  const [tab, setTab] = useState('preview')
  const [projects, setProjects] = useState([])
  const [currentProjectId, setCurrentProjectId] = useState(null)
  const [followUp, setFollowUp] = useState('')
  const [versions, setVersions] = useState([])
  const [liveAgents, setLiveAgents] = useState({})
  const [previewMode, setPreviewMode] = useState('desktop')
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 768)
  const [projectSearch, setProjectSearch] = useState('')
  const [view, setView] = useState('home')
  const [theme, setTheme] = useState(() => localStorage.getItem('devmind-theme') || 'light')
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
      document.documentElement.dataset.theme = resolved
    }
    apply()
    localStorage.setItem('devmind-theme', theme)
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  const [savedMessage, setSavedMessage] = useState('')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  async function signUp() {
    const { error } = await supabase.auth.signUp({ email, password })
    setMessage(error ? error.message : 'Account created. Now sign in.')
  }

  async function signIn() {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setMessage(error ? error.message : 'Signed in.')
  }

  async function forgotPassword() {
    if (!email) return setMessage('Enter your email first, then click Forgot password.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    })
    setMessage(error ? error.message : 'Password reset link sent to your email.')
  }

  async function setNewPassword() {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return setMessage(error.message)
    setRecovery(false)
    setMessage('Password updated. You are signed in.')
  }

  async function signOut() {
    await supabase.auth.signOut()
    setResult(null)
    setProjects([])
    setCurrentProjectId(null)
    setVersions([])
    setFollowUp('')
  }

  async function loadProjects() {
    const { data } = await supabase
      .from('projects')
      .select('id, requirement, app_name, plan, files, test_report, agents, api_calls, fix_attempts, created_at')
      .order('created_at', { ascending: false })
    setProjects(data || [])
  }

  useEffect(() => {
    if (user) loadProjects()
  }, [user])

  async function saveProject() {
    if (!result || !user) return
    const { data: inserted, error } = await supabase.from('projects').insert({
      user_id: user.id,
      requirement: result.requirement,
      app_name: result.plan.appName,
      plan: result.plan,
      files: result.files,
      test_report: result.testReport,
      agents: result.agents,
      api_calls: result.apiCalls,
      fix_attempts: result.fixAttempts || 0,
    }).select('id').single()
    if (error) {
      setSavedMessage(error.message)
    } else {
      setSavedMessage('Project saved.')
      if (inserted?.id) setCurrentProjectId(inserted.id)
      loadProjects()
    }
  }

  async function openProject(project) {
    setCurrentProjectId(project.id)
    setVersions([])
    setFollowUp('')
    setLiveAgents({})
    setError('')
    setTab('preview')
    setView('builder')
    try {
      const { data: latestRows } = await supabase
        .from('project_versions')
        .select('*')
        .eq('project_id', project.id)
        .order('version_number', { ascending: false })
        .limit(1)
      const latest = latestRows?.[0]
      if (latest) {
        const normalized = normalizeResult({
          requirement: latest.requirements || project.requirement,
          plan: latest.plan || project.plan,
          files: latest.files,
          testReport: {
            passed: (latest.test_results || []).length > 0 && (latest.test_results || []).every((c) => c.passed),
            checks: latest.test_results || [],
            failures: [],
          },
          agents: project.agents,
          apiCalls: project.api_calls,
          fixAttempts: project.fix_attempts,
          versionNumber: latest.version_number,
        }, project.app_name)
        setResult(normalized)
        setActiveFile(normalized.files[0]?.name || 'index.html')
        setSavedMessage(`Version ${latest.version_number}`)
        return
      }
      const normalized = normalizeResult({
        requirement: project.requirement,
        plan: project.plan,
        files: project.files,
        testReport: project.test_report,
        agents: project.agents,
        apiCalls: project.api_calls,
        fixAttempts: project.fix_attempts,
      }, project.app_name)
      setResult(normalized)
      setActiveFile(normalized.files[0]?.name || 'index.html')
      setSavedMessage('')
    } catch (err) {
      const normalized = normalizeResult({
        requirement: project.requirement,
        plan: project.plan,
        files: project.files,
        testReport: project.test_report,
        agents: project.agents,
        apiCalls: project.api_calls,
        fixAttempts: project.fix_attempts,
      }, project.app_name)
      setResult(normalized)
      setActiveFile(normalized.files[0]?.name || 'index.html')
      setError(err.message || 'Version history could not be loaded. The saved project is open.')
    }
  }

  async function downloadProjectZip() {
    if (!result) return
    const zip = new JSZip()
    for (const f of result.files) zip.file(f.name, f.content)
    const blob = await zip.generateAsync({ type: 'blob' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${result.plan.appName.replace(/\s+/g, '-').toLowerCase()}.zip`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function editProject() {
    if (!currentProjectId || !followUp.trim()) {
      setSavedMessage('Open a saved project first, then write the change.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:5000'
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) throw new Error('Please login first.')
      const res = await fetch(`${apiBase}/api/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ projectId: currentProjectId, prompt: followUp, baseVersionNumber: result?.versionNumber ?? versions[0]?.version_number ?? 0 }),
      })
      const data = await res.json()
      if (!data.ok) {
        // A rejected first edit may have created the initial snapshot;
        // refresh version info so the next edit uses the right base.
        await loadVersions(currentProjectId)
        const { data: latestRows } = await supabase
          .from('project_versions')
          .select('version_number')
          .eq('project_id', currentProjectId)
          .order('version_number', { ascending: false })
          .limit(1)
        if (latestRows?.[0]) {
          setResult((r) => (r ? { ...r, versionNumber: latestRows[0].version_number } : r))
        }
        throw new Error(data.error || 'Edit failed')
      }
      setResult(normalizeResult({ ...data, versionNumber: data.version?.version_number }))
      setFollowUp('')
      setSavedMessage(`Saved as version ${data.version?.version_number ?? ''}.`)
      loadVersions()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function loadVersions(projectId = currentProjectId) {
    if (!projectId) return
    const { data } = await supabase
      .from('project_versions')
      .select('id, version_number, prompt, files, plan, created_at')
      .eq('project_id', projectId)
      .order('version_number', { ascending: false })
    setVersions(data || [])
  }

  async function restoreVersion(version) {
    if (!window.confirm(`Restore version ${version.version_number}? This creates a new version.`)) return
    try {
      const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:5000'
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) throw new Error('Please login first.')
      const res = await fetch(`${apiBase}/api/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ projectId: currentProjectId, versionNumber: version.version_number }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || 'Restore failed')
      setResult((r) => ({
        ...r,
        requirement: data.requirement,
        plan: data.plan,
        files: data.files,
        testReport: data.testReport,
        versionNumber: data.version.version_number,
      }))
      setSavedMessage(`Restored as version ${data.version.version_number}.`)
      loadVersions()
    } catch (err) {
      setError(err.message)
    }
  }

  async function deleteProject(id) {
    await supabase.from('projects').delete().eq('id', id)
    loadProjects()
  }

  function downloadFile(file) {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
    URL.revokeObjectURL(url)
  }


  async function signInWithGoogle() {
    setMessage('')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) setMessage(error.message)
  }

  async function generate() {
    setCurrentProjectId(null)
    setVersions([])
    setFollowUp('')
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:5000'
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) throw new Error('Please login first.')
      setLiveAgents({})
      const res = await fetch(`${apiBase}/api/generate/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ requirement }),
      })
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Generation failed')
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finalResult = null
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const chunks = buffer.split('\n\n')
        buffer = chunks.pop()
        for (const chunk of chunks) {
          const eventLine = chunk.split('\n').find((l) => l.startsWith('event: '))
          const dataLine = chunk.split('\n').find((l) => l.startsWith('data: '))
          if (!eventLine || !dataLine) continue
          const type = eventLine.slice(7)
          const data = JSON.parse(dataLine.slice(6))
          const agentName = { planner: 'Planner', coder: 'Coder', tester: 'Tester', fixer: 'Fixer' }[type.split('-')[0]]
          if (agentName) {
            const status = type.endsWith('started') ? 'running'
              : type.endsWith('skipped') ? 'skipped' : 'completed'
            setLiveAgents((prev) => ({ ...prev, [agentName]: { agent: agentName, status, durationMs: data.durationMs } }))
          }
          if (type === 'generation-completed') finalResult = data.result
          if (type === 'generation-failed') throw new Error(data.error || 'Generation failed')
        }
      }
      if (!finalResult) throw new Error('Generation ended without a result. It was not restarted automatically.')
      setResult(normalizeResult(finalResult))
      setActiveFile(finalResult.files[0]?.name || 'index.html')
      setTab('preview')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const agentStatus = useMemo(() => {
    const map = { ...liveAgents }
    if (result) {
      for (const a of result.agents) map[a.agent] = a
    }
    return map
  }, [result, liveAgents])


  const analytics = useMemo(() => {
    if (!projects.length) return null
    const total = projects.length
    const passed = projects.filter((p) => p.test_report?.passed).length
    const totalCalls = projects.reduce((a, p) => a + (p.api_calls || 0), 0)
    const totalFixes = projects.reduce((a, p) => a + (p.fix_attempts || 0), 0)

    const agentTotals = {}
    for (const project of projects) {
      for (const a of project.agents || []) {
        if (!agentTotals[a.agent]) agentTotals[a.agent] = { totalMs: 0, runs: 0 }
        agentTotals[a.agent].totalMs += a.durationMs || 0
        agentTotals[a.agent].runs += 1
      }
    }
    const agentAverages = Object.entries(agentTotals).map(([name, v]) => ({
      name,
      seconds: v.totalMs / v.runs / 1000,
    }))
    const maxSeconds = Math.max(...agentAverages.map((a) => a.seconds), 0.1)

    return {
      total,
      passed,
      passRate: Math.round((passed / total) * 100),
      averageCalls: (totalCalls / total).toFixed(1),
      totalFixes,
      agentAverages,
      maxSeconds,
    }
  }, [projects])

  const previewHtml = useMemo(() => (result ? buildPreview(result.files) : ''), [result])
  const currentFile = result?.files.find((f) => f.name === activeFile)

  if (!user) {
    return (
      <main className="auth-page">
        <section className="auth-left">
          <div className="auth-brand"><span className="auth-mark">D</span><strong>DevMind <span>V2</span></strong></div>
          <h1>Build apps with<br />an AI team.</h1>
          <ol className="auth-steps">
            <li>Plan</li>
            <li>Code</li>
            <li>Test</li>
            <li>Repair</li>
          </ol>
        </section>
        <section className="auth-right">
          <div className="auth-theme">
            <select aria-label="Workspace theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </select>
          </div>
          <div className="auth-form">
            <h2>Welcome back</h2>
            <p className="sub">Sign in to DevMind V2</p>
            <label className="label" htmlFor="auth-email">Email</label>
            <input id="auth-email" type="email" placeholder="Enter your email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <label className="label" htmlFor="auth-password">Password</label>
            <input id="auth-password" type="password" placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button className="ghost small auth-forgot" onClick={forgotPassword}>Forgot password?</button>
            <button className="primary auth-submit" onClick={signIn}>Sign in</button>
            <p className="auth-or">Or</p>
            <button className="google-btn" onClick={signInWithGoogle}>Continue with Google</button>
            <p className="msg">Don't have an account? <button className="ghost small" onClick={signUp}>Create account</button></p>
            {message && <p className="msg">{message}</p>}
          </div>
        </section>
      </main>
    )
  }

  if (recovery) {
    return (
      <main className="page">
        <section className="card">
          <h1>Set a new password</h1>
          <input type="password" placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button onClick={setNewPassword}>Update password</button>
          {message && <p className="msg">{message}</p>}
        </section>
      </main>
    )
  }

  return (
    <div className={`layout ${sidebarOpen ? '' : 'collapsed'}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <strong>DevMind V2</strong>
          <button className="ghost small" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle sidebar">
            {sidebarOpen ? '‹' : '›'}
          </button>
        </div>
        {sidebarOpen && (
          <>
            <button className="primary" onClick={() => { setResult(null); setCurrentProjectId(null); setVersions([]); setView('home') }}>
              + New project
            </button>
            <nav className="sidebar-nav" aria-label="Workspace">
              <button className={`nav-item ${view === 'home' ? 'active' : ''}`} onClick={() => setView('home')}>Home</button>
              <button className={`nav-item ${view === 'builder' ? 'active' : ''}`} onClick={() => setView('builder')}>Builder</button>
              <button className={`nav-item ${view === 'analytics' ? 'active' : ''}`} onClick={() => setView('analytics')}>Analytics</button>
            </nav>
            <span className="muted small-text">Recent projects</span>
            <input
              placeholder="Search projects"
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
              aria-label="Search projects"
            />
            <nav className="sidebar-projects" aria-label="Saved projects">
              {projects
                .filter((p) => p.app_name.toLowerCase().includes(projectSearch.toLowerCase()))
                .map((p) => (
                  <button key={p.id} className="ghost small" disabled={busy} onClick={() => openProject(p)}>
                    {p.app_name}
                  </button>
                ))}
            </nav>
            <div className="sidebar-user">
              <span className="muted small-text">{user.email}</span>
              <button className="ghost small" onClick={signOut}>Sign out</button>
            </div>
          </>
        )}
      </aside>
      <div className={`shell view-${view}`}>
      <header className="topbar">
        <div>
          <strong>DevMind V2</strong>
          <span className="muted"> multi-agent workspace</span>
        </div>
        <div className="row tight">
          <select aria-label="Workspace theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
          <span className="muted">{user.email}</span>
          <button className="ghost small" onClick={signOut}>Sign out</button>
        </div>
      </header>

      {view === 'home' && (
      <section className="panel">
        <h1 className="home-title">What do you want to build?</h1>
        <p className="home-sub">Describe a small web app and let multiple AI agents plan, build, and deliver it for you.</p>
        <textarea
          id="req"
          rows={3}
          placeholder="Describe the app you want to build..." maxLength={2000}
          value={requirement}
          onChange={(e) => setRequirement(e.target.value)}
        />
        <span className="muted small-text">{requirement.length} / 2,000</span>
        <button className="primary" disabled={busy || requirement.trim().length < 5} onClick={() => { setView('builder'); generate() }}>
          {busy ? 'Agents are working…' : 'Generate app →'}
        </button>
        <div className="row tight starter-row">
          <button className="ghost small" onClick={() => setRequirement('Build a task manager with add, complete and delete')}>A simple task manager with add, complete, and delete.</button>
          <button className="ghost small" onClick={() => setRequirement('Build a notes app with create, edit and delete')}>A clean notes app with create, edit, and delete notes.</button>
        </div>
        {busy && <p className="msg">Planner, Coder and Tester are running. This usually takes 10–20 seconds.</p>}
        {error && <p className="error">{error}</p>}
      </section>
      )}

      {view === 'builder' && (busy || result || error) && (
        <section className="panel builder-left">
          <h2>Prompt</h2>
          <p className="msg">{result?.requirement || requirement || 'No prompt yet.'}</p>
          {result && currentProjectId && (
            <div className="row tight">
              <input
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder="Follow-up change, e.g. add dark mode"
                maxLength={2000}
              />
              <button className="small" onClick={editProject} disabled={busy}>
                {busy ? 'Editing...' : 'Edit application'}
              </button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <h2>Build with AI Agents</h2><p className="muted">Multi-agent app builder for small single-page HTML/CSS/JS apps.</p><h3>Agent activity</h3>
          <div className="agents">
            {AGENT_ORDER.map((name) => {
              const a = agentStatus[name]
              const state = a ? a.status : 'waiting'
              return (
                <div key={name} className={`agent ${state}`}>
                  <span className="dot" />
                  <div>
                    <div className="agent-name">{name}</div>
                    <div className="muted small-text">
                      {a ? (Number.isFinite(a.durationMs) ? `${a.status} · ${(a.durationMs / 1000).toFixed(1)}s` : a.status) : state}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {result && (
            <p className="msg">
              {result.plan.appName} · {result.apiCalls} AI calls · tests {result.testReport.passed ? 'passed' : 'failed'}
              {result.fixAttempts > 0 ? ` · ${result.fixAttempts} fix attempt(s)` : ''}
            </p>
          )}
        </section>
      )}


      {view === 'builder' && !busy && !result && !error && (
        <section className="panel builder-left"><h2>Builder</h2><p className="msg">No app yet. Go to Home, write a prompt and generate, or open a saved project.</p></section>
      )}
      {view === 'builder' && !result && (
        <section className="panel builder-right"><h2>Preview</h2><p className="msg">{busy ? 'Agents are working. Your app preview will appear here.' : 'No preview yet. Generate an app or open a saved project.'}</p></section>
      )}
      {view === 'analytics' && !analytics && (
        <section className="panel"><h2>Analytics</h2><p className="msg">No saved projects yet. Save a generated app and its numbers will appear here.</p></section>
      )}
      {view === 'analytics' && analytics && (
        <section className="panel">
          <h1 className="analytics-title">Project analytics</h1><p className="muted">Saved projects only</p>
          <div className="stats">
            <div className="stat">
              <div className="stat-value">{analytics.total}</div>
              <div className="muted small-text">Saved projects</div>
            </div>
            <div className="stat">
              <div className="stat-value">{analytics.passRate}%</div>
              <div className="muted small-text">Static pass rate</div>
            </div>
            <div className="stat">
              <div className="stat-value">{analytics.averageCalls}</div>
              <div className="muted small-text">Reported AI calls (avg)</div>
            </div>
            <div className="stat">
              <div className="stat-value">{analytics.totalFixes}</div>
              <div className="muted small-text">Repair attempts</div>
            </div>
          </div>

          <h3>Average agent time</h3>
          <div className="bars">
            {analytics.agentAverages.map((a) => (
              <div key={a.name} className="bar-row">
                <span className="bar-label">{a.name}</span>
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={{ width: `${Math.max(4, (a.seconds / analytics.maxSeconds) * 100)}%` }}
                  />
                </div>
                <span className="muted small-text">{a.seconds.toFixed(1)}s</span>
              </div>
            ))}
          </div>
          <p className="msg">Runtime and functional evaluation is offline.</p>
        </section>
      )}

      {view === 'home' && projects.length === 0 && (
        <section className="panel"><h2>Recent projects</h2><p className="msg">No saved projects yet. Generate an app above and save it.</p></section>
      )}
      {view === 'home' && projects.length > 0 && (
        <section className="panel">
          <h2>Recent projects</h2>
          <ul className="projects">
            {projects.map((project) => (
              <li key={project.id}>
                <button className="ghost small" onClick={() => openProject(project)}>
                  {project.app_name}
                </button>
                <span className="muted small-text">
                  {new Date(project.created_at).toLocaleString()}
                </span>
                <button className="ghost small" onClick={() => deleteProject(project.id)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view === 'builder' && result && (
        <section className="panel builder-right">
          <div className="row spread">
            <h2>{result.plan.appName}</h2>
            <div className="row tight">
              <button className={tab === 'preview' ? 'small' : 'ghost small'} onClick={() => setTab('preview')}>Preview</button>
              <button className={tab === 'code' ? 'small' : 'ghost small'} onClick={() => setTab('code')}>Code</button>
              <button className={tab === 'plan' ? 'small' : 'ghost small'} onClick={() => setTab('plan')}>Plan</button>
              <button className={tab === 'tests' ? 'small' : 'ghost small'} onClick={() => setTab('tests')}>Tests</button>
              <button className={tab === 'history' ? 'small' : 'ghost small'} onClick={() => { setTab('history'); loadVersions() }}>History</button>
              <button className="small" onClick={saveProject}>Save project</button>
            </div>
          </div>
          {savedMessage && <p className="msg">{savedMessage}</p>}
          {tab === 'preview' && (
            <>
              <div className="row tight" role="group" aria-label="Preview size">
                {['desktop', 'tablet', 'mobile'].map((m) => (
                  <button key={m} className={previewMode === m ? 'small' : 'ghost small'} onClick={() => setPreviewMode(m)}>
                    {m}
                  </button>
                ))}
                <button className="ghost small" onClick={downloadProjectZip}>Download ZIP</button>
              </div>
              <iframe
                className={`preview preview-${previewMode}`}
              title="Generated app preview"
              sandbox="allow-scripts"
                srcDoc={previewHtml}
              />
            </>
          )}

          {tab === 'code' && (
            <>
              <div className="row tight files">
                {result.files.map((f) => (
                  <button
                    key={f.name}
                    className={activeFile === f.name ? 'small' : 'ghost small'}
                    onClick={() => setActiveFile(f.name)}
                  >
                    {f.name}
                  </button>
                ))}
                {currentFile && (
                  <button className="ghost small" onClick={() => downloadFile(currentFile)}>
                    Download {currentFile.name}
                  </button>
                )}
              </div>
              <Editor
                height="520px"
                language={currentFile?.name.endsWith('.css') ? 'css' : currentFile?.name.endsWith('.js') ? 'javascript' : 'html'}
                value={currentFile?.content || ''}
                theme={document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'light'}
                options={{ readOnly: true, minimap: { enabled: false }, fontFamily: 'JetBrains Mono', fontSize: 13 }}
              />
            </>
          )}

          {tab === 'plan' && (
            <div className="plan">
              <p>{result.plan.summary}</p>
              <h3>Features</h3>
              <ul>{result.plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
              <h3>Acceptance criteria</h3>
              <ul>{result.plan.acceptanceCriteria.map((c) => <li key={c}>{c}</li>)}</ul>
            </div>
          )}

          {tab === 'history' && (
            <ul className="projects">
              {versions.length === 0 && <li className="muted">No versions yet. Edit a saved project to create one.</li>}
              {versions.map((v) => (
                <li key={v.id}>
                  <span>Version {v.version_number}: {v.prompt}</span>
                  <span className="muted small-text">{new Date(v.created_at).toLocaleString()}</span>
                  <button className="ghost small" onClick={() => restoreVersion(v)}>Restore</button>
                  {versions[versions.indexOf(v) + 1] && (
                    <span className="muted small-text">
                      files changed vs previous: {v.files.filter((f, i) => f.content !== versions[versions.indexOf(v) + 1].files[i]?.content).length}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {tab === 'tests' && (
            <>
              <p className="msg">Production verification: static checks only. Runtime and functional testing run offline.</p>
              {result.repairReport && (
                <p className="msg">
                  Repair attempts: {result.repairReport.attempts?.length || 0}
                  {' · '}accepted: {result.repairReport.attempts?.filter((a) => a.status === 'accepted').length || 0}
                  {' · '}rolled back: {result.repairReport.attempts?.filter((a) => a.status === 'rejected').length || 0}
                </p>
              )}
              <ul className="checks">
              {result.testReport.checks.map((c) => (
                <li key={c.name} className={c.passed ? 'pass' : 'fail'}>
                  {c.passed ? '✓' : '✗'} {c.name}{c.detail ? ` — ${c.detail}` : ''}
                </li>
              ))}
              </ul>
            </>
          )}
        </section>
      )}
      </div>
    </div>
  )
}

export default App
