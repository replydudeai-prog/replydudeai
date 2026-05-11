export default function Privacy() {
  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: '80px 24px 60px' }}>
      <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 8 }}>Privacy Policy</h1>
      <p style={{ color: '#888', fontSize: 13, marginBottom: 32 }}>Last updated: April 12, 2026</p>

      <Section title="1. Information We Collect">
        <ul>
          <li><strong>Account information:</strong> Wallet addresses (for wallet login), usernames, and encrypted passwords.</li>
          <li><strong>Configuration data:</strong> Campaign settings, AI personas, tracked accounts, keywords, and flow configurations.</li>
          <li><strong>Usage data:</strong> Comments posted, engagement metrics, session logs, and activity history.</li>
          <li><strong>Browser data:</strong> When using the desktop app, browser profile copies are created locally on your device to run sessions. These are not transmitted to our servers.</li>
          <li><strong>API keys:</strong> If you provide your own AI API keys, they are stored encrypted in our database and used solely to process your AI requests.</li>
        </ul>
      </Section>

      <Section title="2. How We Use Your Information">
        <ul>
          <li>To provide and operate the Service, including generating AI comments and managing campaigns.</li>
          <li>To authenticate your identity and maintain your session.</li>
          <li>To track engagement metrics and campaign performance.</li>
          <li>To improve the Service and fix bugs.</li>
          <li>We do not sell your personal information to third parties.</li>
        </ul>
      </Section>

      <Section title="3. Data Storage">
        <ul>
          <li>Account data and configurations are stored in our database.</li>
          <li>Browser profiles and session data are stored locally on your device and are never uploaded to our servers (except in server mode where cookies are stored encrypted).</li>
          <li>AI-generated comments and engagement data are stored for your campaign analytics.</li>
        </ul>
      </Section>

      <Section title="4. Third-Party Services">
        <ul>
          <li><strong>AI providers:</strong> Your post content is sent to AI providers (xAI/Grok, Anthropic/Claude, OpenAI, Google/Gemini) to generate replies. These providers have their own privacy policies.</li>
          <li><strong>Social media platforms:</strong> The Service interacts with X (Twitter) and Instagram on your behalf. Your activity is subject to their privacy policies.</li>
          <li><strong>WalletConnect:</strong> Wallet authentication uses WalletConnect protocol. No private keys are ever transmitted or stored.</li>
        </ul>
      </Section>

      <Section title="5. Data Security">
        <ul>
          <li>Passwords are hashed using bcrypt.</li>
          <li>API keys and tokens are encrypted at rest.</li>
          <li>All communications use HTTPS/TLS encryption.</li>
          <li>We implement reasonable security measures but cannot guarantee absolute security.</li>
        </ul>
      </Section>

      <Section title="6. Data Retention">
        <ul>
          <li>Your data is retained as long as your account is active.</li>
          <li>You can delete your account at any time from Settings, which permanently removes your data.</li>
          <li>Activity logs and comment history may be retained for up to 90 days after account deletion for legal and audit purposes.</li>
        </ul>
      </Section>

      <Section title="7. Your Rights">
        <ul>
          <li>You can access, modify, or delete your account data at any time through the app.</li>
          <li>You can export your campaign data and comment history.</li>
          <li>You can disconnect wallet addresses from your account.</li>
          <li>You can request complete data deletion by contacting us.</li>
        </ul>
      </Section>

      <Section title="8. Cookies">
        The landing page does not use tracking cookies. The desktop application stores session tokens locally using Electron's secure storage.
      </Section>

      <Section title="9. Children's Privacy">
        The Service is not intended for users under 18 years of age. We do not knowingly collect information from children.
      </Section>

      <Section title="10. Changes to This Policy">
        We may update this Privacy Policy from time to time. We will notify users of significant changes through the app or website.
      </Section>

      <Section title="11. Contact">
        For privacy-related questions or data requests, contact us at <a href="mailto:privacy@replydude.ai" style={{ color: '#3b82f6' }}>privacy@replydude.ai</a>.
      </Section>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div style={{ marginBottom: 28 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>{title}</h2>
      <div style={{ fontSize: 14, lineHeight: 1.7, color: '#ccc' }}>{children}</div>
    </div>
  )
}
