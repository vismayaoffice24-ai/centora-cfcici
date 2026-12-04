import { loadEnv, readConfig } from './src/config.js';
import { createServer } from './src/server.js';

loadEnv();
const config = readConfig();
const { server } = createServer(config);
server.listen(config.port, () => {
  console.log(`Centora server running on http://localhost:${config.port}`);
  console.log(`Database: ${config.dbPath}`);
  console.log(`OTP provider: ${config.otp.provider}`);
});
