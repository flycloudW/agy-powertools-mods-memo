#!/usr/bin/env node
import { runCliAsync } from '../lib/cli.mjs';

const res = await runCliAsync(process.argv.slice(2));
if (res.stdout) process.stdout.write(res.stdout);
if (res.stderr) process.stderr.write(res.stderr);
process.exitCode = res.exitCode;
