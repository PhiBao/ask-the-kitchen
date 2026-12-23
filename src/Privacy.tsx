export function Privacy() {
  return (
    <main className="sheet page-frame">
      <article className="prose">
        <p className="eyebrow">Privacy</p>
        <h1>How Ask the Kitchen handles your data</h1>
        <p>
          Ask the Kitchen asks a participating restaurant about dishes you choose and puts what staff said beside each
          dish for you to double-check at the table. It does not tell you what to order and does not decide whether food
          is safe.
        </p>
        <h2>What we collect</h2>
        <ul>
          <li>Your sign-in identity from WorkOS.</li>
          <li>Your selected ingredient topics (for example peanut, sesame, gluten) and the dishes you choose.</li>
          <li>A menu photo or a registered menu URL, and the restaurant branch you select.</li>
          <li>For a call: the staff transcript and a recording, only after the restaurant agrees to recording and transcription.</li>
        </ul>
        <h2>What we never ask for</h2>
        <p>No names of people with allergies, no diagnoses, no birth dates, no medical history. Keep it to the topics you want asked.</p>
        <h2>Who sees it</h2>
        <ul>
          <li>You and members of your household (owner and editors) can see the plan and reviewed results.</li>
          <li>Only the household owner (the permitted operator) can start a call, listen to audio, review quotes, and create a private pass link.</li>
          <li>A restaurant hears only the selected topics and dish questions read aloud by the caller, plus the disclosure.</li>
          <li>A Called-Ahead Pass exposes only the reviewed staff excerpts and open questions you choose to share, to anyone holding the link until it expires.</li>
        </ul>
        <h2>How long we keep it</h2>
        <p>
          Draft checks expire after 24 hours. Menu photos and call audio are removed within 24 hours. Check details are
          removed within 7 days. You can delete a check or your household at any time.
        </p>
        <h2>Processors</h2>
        <p>
          Convex (backend), WorkOS (sign-in), Photon and LiveKit (telephony), AssemblyAI (speech), Treg and Firecrawl
          (restaurant menu data), Mastra with a hosted model (reading menus and aligning quotes), Sentry (error capture
          without call content).
        </p>
      </article>
    </main>
  );
}
