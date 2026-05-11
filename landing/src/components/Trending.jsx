const trends = ['Bitcoin ETF', 'AI Agents', 'Solana', 'Fed Rate Cut', 'Ethereum', 'Apple WWDC', 'DeFi Summer', 'GPT-5', 'World Cup', 'Space X']

export default function Trending() {
  return (
    <section className="trending-section">
      <div className="container trending-inner">
        <div className="trending-text">
          <p className="feature-problem">"My replies feel generic and dated"</p>
          <h2>Your comments reference what's happening today</h2>
          <p className="text-muted">ReplyDude scrapes X trending topics every few hours and feeds them to the AI. Your replies mention current events, holidays, and viral moments — making them feel timely and human.</p>
        </div>
        <div className="trending-chips">
          {trends.map((t, i) => (
            <span key={i} className={`trend-chip ${i >= 8 ? 'trend-dim' : ''}`}>#{i + 1} {t}</span>
          ))}
        </div>
      </div>
    </section>
  )
}
