// Address of the Python agent backend (adk api_server).
// In development the app calls '/api', which metro.config.js forwards to
// http://localhost:8000 (same origin, so no CORS issues).
// For a deployed site, set PROD_API_URL to your hosted backend URL and add the
// site URL to --allow_origins.
const PROD_API_URL = 'http://localhost:8000';
export const API_URL = __DEV__ ? '/api' : PROD_API_URL;
export const APP_NAME = 'health_assistant';
