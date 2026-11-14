export default function Home() {
  return (
    <main>
      <h1>KonFeaturely</h1>
      <p>A demo feature-flag API. Create flags per project and environment, target them, and evaluate them for any user.</p>
      <p>
        Base URL: <code>https://konfeaturely.vercel.app/v1</code>
      </p>
      <p>
        Check that it&apos;s up: <a href="/v1/health">/v1/health</a>
      </p>
      <p>
        <a href="/sign-in">Sign in</a> to claim a sandbox or manage an organization.
      </p>
    </main>
  );
}
