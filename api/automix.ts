import { createServer } from 'node:http';
import { automixHandler } from '../server/automix/http.js';

export default createServer(automixHandler);
