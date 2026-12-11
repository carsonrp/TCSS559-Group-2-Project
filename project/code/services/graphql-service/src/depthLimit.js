import { GraphQLError, Kind } from 'graphql';

// Rejects operations nested deeper than maxDepth fields, before anything runs.
// Fragments count toward the depth of the place they are spread.

export function depthLimit(maxDepth) {
  return (context) => {
    const fragments = Object.fromEntries(
      context.getDocument().definitions
        .filter((d) => d.kind === Kind.FRAGMENT_DEFINITION)
        .map((d) => [d.name.value, d])
    );

    function depthOf(selectionSet, depth, seen) {
      if (!selectionSet) return depth;
      let max = depth;
      for (const sel of selectionSet.selections) {
        if (sel.kind === Kind.FIELD) {
          max = Math.max(max, depthOf(sel.selectionSet, depth + 1, seen));
        } else if (sel.kind === Kind.INLINE_FRAGMENT) {
          max = Math.max(max, depthOf(sel.selectionSet, depth, seen));
        } else if (sel.kind === Kind.FRAGMENT_SPREAD && !seen.has(sel.name.value)) {
          const fragment = fragments[sel.name.value];
          if (fragment) max = Math.max(max, depthOf(fragment.selectionSet, depth, new Set([...seen, sel.name.value])));
        }
      }
      return max;
    }

    return {
      OperationDefinition(node) {
        const depth = depthOf(node.selectionSet, 0, new Set());
        if (depth > maxDepth) {
          context.reportError(new GraphQLError(
            `Query depth ${depth} exceeds the limit of ${maxDepth}`,
            { nodes: [node], extensions: { code: 'DEPTH_LIMIT_EXCEEDED', status: 400, details: { depth, max_depth: maxDepth } } }
          ));
        }
      },
    };
  };
}
