const port = Number(process.env.PORT) || 4178;
import { startCatalogueServer } from './catalogue-server.mjs';

const { url } = await startCatalogueServer({ port, host: '127.0.0.1' });
console.log(`SpiceXL desktop server: ${url}`);
