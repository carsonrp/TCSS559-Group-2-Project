import dotenv from 'dotenv';
import app from './app.js';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '../../.env' });
const port = Number(process.env.PORT) || 3040;
app.listen(port, () => {
  console.log(`AI Service is running on port ${port}`);
});
