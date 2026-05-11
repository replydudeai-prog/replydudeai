export default function HowItWorks() {
  return (
    <section className="how-section" id="how-it-works">
      <div className="container">
        <p className="section-label">How it works</p>
        <h2 className="section-title">From download to autopilot in 5 minutes</h2>

        <div className="how-timeline">
          <Step num="1" title="Connect your accounts" desc="Log into X and Instagram in your browser. That's it. No passwords, no tokens, no OAuth.">
            <div className="how-mock">
              <div className="how-mock-row">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#1a2233"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
                <span>X / Twitter</span>
                <span className="how-connected">Connected</span>
              </div>
              <div className="how-mock-row">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#E1306C"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>
                <span>Instagram</span>
                <span className="how-connected">Connected</span>
              </div>
            </div>
          </Step>

          <Step num="2" title="Describe your campaign in one line" desc="Tell the AI what you want. It researches trends, picks accounts, writes your persona, and sets everything up.">
            <div className="how-mock">
              <div className="how-prompt">
                <span className="how-cursor" />
                "grow my crypto brand by engaging with top defi and solana builders"
              </div>
              <div className="how-generating">
                <span className="how-spinner" />
                AI researching trends, selecting accounts, building persona...
              </div>
            </div>
          </Step>

          <Step num="3" title="Press start" desc="One click. ReplyDude auto-follows accounts, turns on notifications, and starts monitoring.">
            <div className="how-mock">
              <div className="how-start-row">
                <a href="#download" className="how-start-btn how-start-cta">Start</a>
                <div className="how-status">
                  <span className="how-live-dot" />
                  Monitoring 15 accounts... commented 3 times in last hour
                </div>
              </div>
            </div>
          </Step>

          <Step num="4" title="It gets smarter every day" desc="AI analysis reads your best and worst comments, adjusts your persona, and finds new opportunities." last cta>
            <div className="how-mock">
              {[
                { week: 'Week 1', w: 20, val: '2.1K views' },
                { week: 'Week 2', w: 45, val: '8.4K views' },
                { week: 'Week 3', w: 72, val: '19K views' },
                { week: 'Week 4', w: 95, val: '45K views' },
              ].map((r, i) => (
                <div key={i} className="how-bar-row">
                  <span className="how-bar-label">{r.week}</span>
                  <div className="how-bar"><div className="how-bar-fill" style={{ width: `${r.w}%` }} /></div>
                  <span className="how-bar-val">{r.val}</span>
                </div>
              ))}
            </div>
          </Step>
        </div>
      </div>
    </section>
  )
}

function Step({ num, title, desc, children, last, cta }) {
  return (
    <div className="how-step reveal">
      <div className="how-step-left">
        <div className="how-num-circle">{num}</div>
        {!last && <div className="how-connector" />}
      </div>
      <div className="how-step-body">
        <h3>{title}</h3>
        <p>{desc}</p>
        {children}
        {cta && <a href="#download" className="inline-cta">Get started in 5 minutes <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg></a>}
      </div>
    </div>
  )
}
