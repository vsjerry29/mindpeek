// Provider-health assertions require configured keys. The suite injects mock SDK
// clients, so substitute dummy credentials and keep the project's .env out.
process.env.DOTENV_CONFIG_PATH = process.platform === "win32" ? "NUL" : "/dev/null";
process.env.GEMINI_API_KEY = "test-gemini-key-for-mock";
process.env.GROQ_API_KEY = "test-groq-key-for-mock";
process.env.TURSO_DATABASE_URL = "";
process.env.TURSO_AUTH_TOKEN = "";
delete process.env.VERCEL;
