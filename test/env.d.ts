declare module "*?raw" {
  const content: string;
  export default content;
}

// Lets tests call the Worker through `exports.default` with full types.
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("../src/worker/index");
  }
}

declare namespace Cloudflare {
  interface Env {
    TEST_PEOPLE_MIGRATIONS: import("cloudflare:test").D1Migration[];
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
