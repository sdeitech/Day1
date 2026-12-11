// DEMO ONLY. A real deployment verifies a signed token from the sign-in system and takes the ids from it.
const DEMO = {
  'demo-token-1': { patientId: 'pat_demo1', customerId: 'cus_demo1' },
  'demo-token-2': { patientId: 'pat_demo2', customerId: 'cus_demo2' },
};

export const resolveIdentity = (token) => (token && DEMO[token] ? { ...DEMO[token] } : null);

// The demo sign-in choices the browser page offers. Never exported to production builds of the page.
const NAMES = ['Alex Morgan', 'Sam Rivera']; // made-up people
export const demoIdentities = Object.keys(DEMO).map((token, i) => ({ label: NAMES[i] ?? `Person ${i + 1}`, token }));
