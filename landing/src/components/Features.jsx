export default function Features() {
  return (
    <section className="features" id="features">
      <div className="container">
        {/* Feature 1: Notification monitor — with agitation */}
        <div className="feature-block reveal">
          <div className="feature-text">
            <p className="feature-problem">"I can't monitor 15 accounts 24 hours a day"</p>
            <h3>You don't have to. The bot never sleeps.</h3>
            <p>ReplyDude watches X notifications around the clock. When a tracked account posts, it waits 60 seconds to read the post, then drops your reply. You wake up to engagement you didn't have to earn manually.</p>
            <ul className="feature-bullets">
              <li>Replies within 90 seconds of any post</li>
              <li>Auto-follows and enables notifications for you</li>
              <li>Custom angle per account — different take for each creator</li>
              <li>Works while you sleep, eat, or touch grass</li>
            </ul>
            <a href="#download" className="inline-cta">Stop missing posts <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg></a>
          </div>
          <div className="feature-visual">
            <MockMonitor />
          </div>
        </div>

        {/* Feature 2: AI Persona — with agitation */}
        <div className="feature-block feature-reverse reveal">
          <div className="feature-text">
            <p className="feature-problem">"Bot replies are obvious and cringe"</p>
            <h3>This one sounds like you wrote it.</h3>
            <p>You define your personality once — your voice, your opinions, your style. The AI matches it across hundreds of comments. It even learns from your best performing replies and evolves over time.</p>
            <ul className="feature-bullets">
              <li>Define your personality, opinions, and style once</li>
              <li>AI evolves based on what gets engagement</li>
              <li>Different voice for X vs Instagram</li>
              <li>Include example comments so it nails your tone from day one</li>
            </ul>
          </div>
          <div className="feature-visual">
            <MockPersona />
          </div>
        </div>

        {/* Feature 3: One-prompt campaign */}
        <div className="feature-block reveal">
          <div className="feature-text">
            <p className="feature-problem">"Setting this up sounds like a lot of work"</p>
            <h3>One sentence. Entire campaign.</h3>
            <p>Type what you want in plain English. The AI researches live trending data, picks the best accounts and keywords, writes your persona, and configures everything. Ready to run in under a minute.</p>
            <ul className="feature-bullets">
              <li>Researches Google Trends, Reddit, CoinGecko, and more</li>
              <li>Picks accounts based on post frequency and reach</li>
              <li>Writes separate X and Instagram personas</li>
              <li>Configures timing and cooldowns automatically</li>
            </ul>
            <a href="#download" className="inline-cta">Build your first campaign <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg></a>
          </div>
          <div className="feature-visual">
            <MockCampaign />
          </div>
        </div>

        {/* Feature 4: Analytics — with agitation */}
        <div className="feature-block feature-reverse reveal">
          <div className="feature-text">
            <p className="feature-problem">"How do I know if it's actually working?"</p>
            <h3>Every comment is tracked.</h3>
            <p>Full engagement dashboard per campaign. See views, likes, replies on every comment. Track which accounts and keywords drive the most reach. Watch your follower count grow in real time.</p>
            <ul className="feature-bullets">
              <li>Views, likes, and replies on every comment</li>
              <li>Track which accounts get you the most reach</li>
              <li>Follower growth per campaign</li>
              <li>Compare strategies side by side</li>
            </ul>
          </div>
          <div className="feature-visual">
            <MockChart />
          </div>
        </div>

        <div className="features-cta">
          <p>Every hour you're not in reply sections, someone else is growing from them.</p>
          <a href="#download" className="btn-primary">Get ReplyDude</a>
          <span className="features-cta-sub">~$0.02 per comment · No subscription</span>
        </div>
      </div>
    </section>
  )
}

function MockMonitor() {
  const accounts = [
    { name: '@VitalikButerin', status: 'Watching' },
    { name: '@coinbase', status: 'Watching' },
    { name: '@WuBlockchain', status: 'Commenting...', active: true },
    { name: '@Cointelegraph', status: 'Watching' },
  ]
  return (
    <div className="mock-card">
      {accounts.map((a, i) => (
        <div key={i} className={`mock-row ${a.active ? 'mock-row-active' : ''}`}>
          <span className={`mock-dot ${a.active ? 'mock-dot-fire' : 'mock-dot-live'}`} />
          <span className="mock-name">{a.name}</span>
          <span className={`mock-status ${a.active ? 'mock-status-active' : ''}`}>{a.status}</span>
        </div>
      ))}
    </div>
  )
}

function MockPersona() {
  return (
    <div className="mock-card">
      <div className="mock-persona-header">
        <div className="mock-avatar">B</div>
        <div>
          <div className="mock-persona-name">The Bold Builder</div>
          <div className="text-muted" style={{fontSize:12}}>X Persona</div>
        </div>
      </div>
      <div className="mock-tags">
        <span className="mock-tag">Be direct</span>
        <span className="mock-tag">1-2 sentences</span>
        <span className="mock-tag">Contrarian takes</span>
      </div>
      <div className="mock-example">
        <div className="mock-example-label">AI output:</div>
        <div className="mock-example-text">"hyperliquid's 40x casino just evicted another short seller. bitcoin's post-halving supply squeeze doesnt care about your l signals"</div>
        <div className="mock-example-stats">1,756 views</div>
      </div>
    </div>
  )
}

function MockCampaign() {
  return (
    <div className="mock-card">
      <div className="mock-input">
        <div className="mock-input-label">Campaign brief</div>
        <div className="mock-input-text">"crypto and AI growth campaign targeting defi builders"</div>
      </div>
      <div className="mock-arrow">&#8595;</div>
      <div className="mock-checklist">
        {['12 X accounts selected', '8 Instagram accounts', '6 keywords per platform', 'X persona created', 'IG persona created', 'Session timing configured'].map((t, i) => (
          <div key={i} className="mock-check-item">
            <span className="mock-check">&#10003;</span> {t}
          </div>
        ))}
      </div>
    </div>
  )
}

function MockChart() {
  const days = [
    { label: 'Mon', h: 30 }, { label: 'Tue', h: 55 }, { label: 'Wed', h: 80 },
    { label: 'Thu', h: 65 }, { label: 'Fri', h: 90 }, { label: 'Sat', h: 70 }, { label: 'Sun', h: 45 },
  ]
  return (
    <div className="mock-card">
      <div className="mock-chart-header">
        <span style={{fontWeight:700,fontSize:13}}>Campaign: Crypto Alpha</span>
        <span className="text-muted" style={{fontSize:11}}>Last 7 days</span>
      </div>
      <div className="mock-chart-stats">
        <div><div className="mock-chart-num">4,412</div><div className="text-muted" style={{fontSize:10}}>X Views</div></div>
        <div><div className="mock-chart-num">34</div><div className="text-muted" style={{fontSize:10}}>Likes</div></div>
        <div><div className="mock-chart-num text-green">+32</div><div className="text-muted" style={{fontSize:10}}>Followers</div></div>
      </div>
      <div className="mock-chart-bars">
        {days.map((d, i) => (
          <div key={i} className="mock-chart-day">
            <div className="mock-chart-bar" style={{ height: `${d.h}%` }} />
            <span>{d.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
