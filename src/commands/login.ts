import * as http from 'http';
import * as url from 'url';
import {saveConfig, getConfig} from '../config';
import * as api from '../api';

const AUTH_CALLBACK_PORT = 9876;

export async function login(): Promise<void> {

    const config = getConfig();

    if (await alreadyLoggedIn(config.authToken)) return;

    console.log('Opening browser to log in...');
    console.log('(If browser does not open, visit the URL manually)');
    console.log();

    const loginUrl = `${config.appUrl}/cli-login?port=${AUTH_CALLBACK_PORT}`;

    console.log(`Login URL: ${loginUrl}`);
    console.log();

    await openBrowser(loginUrl);

    // Start local server to receive callback
    const token = await waitForAuthCallback();

    if (!token) {

        console.error('Login failed: No token received');
        process.exit(1);

    }

    saveConfig({authToken: token});
    await verifyLogin();
    process.exit(0);

}

/** True (after saying so) when a saved token still works. */
async function alreadyLoggedIn(authToken: string | undefined): Promise<boolean> {

    if (!authToken) return false;

    const result = await api.whoami();

    if (!result.ok) return false;
    console.log(`Already logged in as ${result.data.email}`);
    console.log('Run "logfox logout" to sign out first.');
    return true;

}

async function openBrowser(loginUrl: string): Promise<void> {

    try {

        const open = (await import('open')).default;

        await open(loginUrl);

    } catch {

        console.log('Could not open browser automatically.');

    }

}

/** Confirm the new token works, then save the user and their first team as the default. */
async function verifyLogin(): Promise<void> {

    const result = await api.whoami();

    if (!result.ok) {

        console.error('Login verification failed:', result.error);
        process.exit(1);

    }

    console.log(`Logged in as ${result.data.email}`);
    saveConfig({userId: result.data.id, userEmail: result.data.email});

    // Get teams and save the first one as default
    const teamsResult = await api.getMyTeams();

    if (teamsResult.ok && teamsResult.data.length > 0) {

        const team = teamsResult.data[0];

        saveConfig({teamId: team.id, teamName: team.name});
        console.log(`Team: ${team.name}`);

        if (teamsResult.data.length > 1) {

            console.log(`(You have ${teamsResult.data.length} teams. Run "logfox teams" to see all.)`);

        }

    }

}

const CALLBACK_SUCCESS_HTML = `
                    <html>
                    <head><title>Logfox CLI</title></head>
                    <body style="font-family: system-ui; text-align: center; padding: 50px;">
                        <h1>Login Successful!</h1>
                        <p>You can close this window and return to the terminal.</p>
                    </body>
                    </html>
                `;

function waitForAuthCallback(): Promise<string | null> {

    return new Promise((resolve) => {

        const server = http.createServer();

        // Timeout after 5 minutes
        const timeoutId = setTimeout(() => {

            server.close();
            resolve(null);

        }, 5 * 60 * 1000);

        server.on('request', (req: http.IncomingMessage, res: http.ServerResponse) => {

            const token = respondToCallback(req, res);

            if (token === undefined) return;
            clearTimeout(timeoutId);
            server.close();
            resolve(token);

        });

        server.listen(AUTH_CALLBACK_PORT, () => {

            console.log(`Waiting for login callback on port ${AUTH_CALLBACK_PORT}...`);

        });

    });

}

/** The callback's token (null if it carried none), or undefined for any other path. */
function respondToCallback(req: http.IncomingMessage, res: http.ServerResponse): string | null | undefined {

    const parsedUrl = url.parse(req.url || '', true);

    if (parsedUrl.pathname !== '/callback') {

        res.writeHead(404);
        res.end('Not found');
        return undefined;

    }

    const token = parsedUrl.query.token as string;

    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end(CALLBACK_SUCCESS_HTML);
    return token || null;

}
