import { useMemo } from 'react';
import { GRAPHQL_URL } from '../api/meetings';
import './GraphiQL.css';

// Shows public/graphiql.html, a standalone GraphiQL page loaded from esm.sh,
// pointed at the GraphQL Service.
//
// The page reads its endpoint from localStorage rather than its URL, so a
// crafted link can't make it send the user's token to another server.
const ENDPOINT_KEY = 'meetingloop.graphqlEndpoint';

export default function GraphiQLPage() {
  const src = useMemo(() => {
    try {
      // GRAPHQL_URL is relative ("/graphql") in Docker builds and absolute
      // ("http://localhost:3030/graphql") in development.
      localStorage.setItem(ENDPOINT_KEY, GRAPHQL_URL);
    } catch {
      // Storage unavailable: the page falls back to /graphql.
    }
    return `${process.env.PUBLIC_URL || ''}/graphiql.html`;
  }, []);

  return (
    <div className="graphiql-page">
      <p className="muted graphiql-hint">
        Explore the MeetingLoop GraphQL API (the GraphQL Service at{' '}
        <code>{GRAPHQL_URL}</code>). Queries run as you, using your current sign-in.
      </p>
      <iframe className="graphiql-frame" src={src} title="GraphiQL" />
    </div>
  );
}
