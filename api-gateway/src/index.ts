import dotenv from 'dotenv';

// Load environment variables before any other imports
dotenv.config();

import app from './app';

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`API Gateway listening on port ${PORT}`);
});

export default app;
