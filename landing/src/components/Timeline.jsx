export default function Timeline() {
  return (
    <>
      {/* HIGH: The solution hook */}
      <section className="solution">
        <div className="container solution-content">
          <p className="solution-label">Meet ReplyDude</p>
          <h2>Your AI reply guy that never sleeps</h2>
          <p className="solution-sub">
            A desktop app that monitors X and Instagram accounts you care about. 24 hours a day. 7 days a week. In your voice.
          </p>
          <div className="solution-stats">
            <div className="sol-stat">
              <div className="sol-stat-num">24/7</div>
              <div className="sol-stat-label">always watching</div>
            </div>
            <div className="sol-divider" />
            <div className="sol-stat">
              <div className="sol-stat-num">2</div>
              <div className="sol-stat-label">platforms</div>
            </div>
            <div className="sol-divider" />
            <div className="sol-stat">
              <div className="sol-stat-num">AI</div>
              <div className="sol-stat-label">sounds like you</div>
            </div>
          </div>
        </div>
      </section>

      {/* LOW vs HIGH: Side by side contrast */}
      <section className="contrast-section">
        <div className="container">
          <h2 className="section-title">Every minute you wait, your reach drops</h2>
          <div className="contrast-grid">
            {/* LEFT: The low */}
            <div className="contrast-card contrast-low reveal">
              <div className="contrast-label">Without ReplyDude</div>
              <div className="contrast-visual">
                <div className="contrast-clock">30+ min</div>
                <div className="contrast-arrow">→</div>
                <div className="contrast-position">#847</div>
              </div>
              <div className="contrast-bar-section">
                <div className="contrast-bar-label">Your impressions</div>
                <div className="contrast-bar-track">
                  <div className="contrast-bar-fill contrast-fill-low" />
                </div>
              </div>
              <div className="contrast-metric">
                <span className="contrast-num">~120</span>
                <span className="contrast-unit">views per reply</span>
              </div>
              <div className="contrast-bullets">
                <span>Buried</span>
                <span>0 engagement</span>
                <span>3hrs/day wasted</span>
              </div>
            </div>

            {/* RIGHT: The high */}
            <div className="contrast-card contrast-high reveal">
              <div className="contrast-label">With ReplyDude</div>
              <div className="contrast-visual">
                <div className="contrast-clock">90 sec</div>
                <div className="contrast-arrow">→</div>
                <div className="contrast-position">#4</div>
              </div>
              <div className="contrast-bar-section">
                <div className="contrast-bar-label">Your impressions</div>
                <div className="contrast-bar-track">
                  <div className="contrast-bar-fill contrast-fill-high" />
                </div>
              </div>
              <div className="contrast-metric">
                <span className="contrast-num">~12,000</span>
                <span className="contrast-unit">views per reply</span>
              </div>
              <div className="contrast-bullets">
                <span>Top 5 reply</span>
                <span>Followers daily</span>
                <span>Runs 24/7</span>
              </div>
              <a href="#download" className="btn-primary contrast-cta">Start replying faster</a>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
