import Reveal from './Reveal'

export default function Hero() {
  return (
    <section className="hero">
      <div className="container">
        <div className="hero-grid">
          <Reveal>
            <div className="hero-text">
              <h1>
                Reply sections make <span className="text-blue">1000s</span> of followers.
                <span className="text-red">You're missing all of them.</span>
              </h1>
              <p className="hero-sub">
                The biggest accounts are posting right now. Their reply sections are filling up with people gaining followers. And you're not there.
              </p>
              <div className="hero-cta">
                <a href="#download" className="btn-primary">Fix this now</a>
                <a href="#how-it-works" className="btn-ghost">See how</a>
              </div>
            </div>
          </Reveal>

          <Reveal delay={200} className="reveal-right">
            <div className="hero-visual">
              <div className="x-post">
                <div className="x-post-header">
                  <div className="x-avatar">V</div>
                  <div className="x-author">
                    <div className="x-name">vitalik.eth <svg width="14" height="14" viewBox="0 0 22 22" fill="#1d9bf0"><path d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/></svg></div>
                    <div className="x-handle">@VitalikButerin</div>
                  </div>
                  <div className="x-time">2m</div>
                </div>
                <div className="x-post-body">
                  The next phase of Ethereum scaling is going to look very different from what most people expect. L2s are just the beginning.
                </div>
                <div className="x-post-actions">
                  <span>💬 847</span>
                  <span>🔁 2.1K</span>
                  <span>❤️ 8.4K</span>
                  <span>👁 124K</span>
                </div>
              </div>

              <div className="x-replies">
                <div className="x-reply x-reply-other">
                  <div className="x-reply-avatar">C</div>
                  <div className="x-reply-content">
                    <span className="x-reply-name">@cryptodev_92</span>
                    <span className="x-reply-time">· 45s</span>
                    <p>the blob fee reduction alone changes the game for rollups</p>
                    <div className="x-reply-stats">👁 2,340 · ❤️ 18</div>
                  </div>
                </div>

                <div className="x-reply x-reply-other">
                  <div className="x-reply-avatar">S</div>
                  <div className="x-reply-content">
                    <span className="x-reply-name">@solana_maxi</span>
                    <span className="x-reply-time">· 1m</span>
                    <p>still waiting for those sub-cent L2 fees you promised in 2024</p>
                    <div className="x-reply-stats">👁 1,890 · ❤️ 42</div>
                  </div>
                </div>

                <div className="x-reply x-reply-missed">
                  <div className="x-reply-avatar x-avatar-you">?</div>
                  <div className="x-reply-content">
                    <span className="x-reply-name x-you-name">@you</span>
                    <p className="x-missed-text">You saw this post 40 minutes later.</p>
                    <div className="x-missed-label">2,000+ views gone. This happens every day.</div>
                  </div>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
