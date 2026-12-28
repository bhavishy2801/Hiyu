// Rebuilds the native helper for this platform into native/bin, where the desktop build picks it up.
import { compileRunner, shippedRunner } from '../engine/runner.js';

console.log('Built', await compileRunner(shippedRunner, process.env.CC || 'gcc'));
