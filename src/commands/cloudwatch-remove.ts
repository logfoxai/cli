import {STSClient, GetCallerIdentityCommand} from '@aws-sdk/client-sts';
import {
    CloudWatchLogsClient,
    DescribeLogGroupsCommand,
    DescribeSubscriptionFiltersCommand,
    DeleteSubscriptionFilterCommand,
    SubscriptionFilter,
} from '@aws-sdk/client-cloudwatch-logs';
import {LambdaClient, GetFunctionCommand} from '@aws-sdk/client-lambda';
import {checkbox, confirm} from '@inquirer/prompts';

const FORWARDER_LAMBDA_NAME = 'LogfoxForwarder';

interface LogfoxFilter {
    logGroupName: string;
    filterName: string;
}

export async function cloudwatchRemove(): Promise<void> {

    console.log('Logfox CloudWatch Remove');
    console.log('========================');
    console.log();

    await checkAwsCredentials();
    console.log();

    const lambdaArn = await findForwarderArn();

    console.log();

    // 3. Find all subscription filters pointing to Logfox
    console.log('Scanning for Logfox subscription filters...');

    const logsClient = new CloudWatchLogsClient({});
    const logfoxFilters = await findLogfoxFilters(logsClient, lambdaArn);

    if (logfoxFilters.length === 0) {

        console.log('No Logfox subscription filters found.');
        console.log('Nothing to remove.');
        process.exit(0);

    }

    console.log(`Found ${logfoxFilters.length} Logfox subscription filter(s)`);
    console.log();

    const toRemove = await chooseFiltersToRemove(logfoxFilters);

    console.log();
    await removeFilters(logsClient, toRemove);

    console.log();
    console.log('Done! The selected log groups will no longer send logs to Logfox.');
    console.log();
    console.log('Note: The Logfox Forwarder Lambda is still deployed.');
    console.log('To completely remove it, delete the Lambda manually in the AWS Console.');

}

async function checkAwsCredentials(): Promise<void> {

    // 1. Check AWS credentials
    console.log('Checking AWS credentials...');

    const sts = new STSClient({});

    try {

        const identity = await sts.send(new GetCallerIdentityCommand({}));
        const region = await sts.config.region() as string;

        console.log(`✓ Using AWS account ${identity.Account} (${region})`);

    } catch {

        console.error('✗ Failed to get AWS credentials.');
        console.error('  Make sure you have AWS credentials configured.');
        console.error('  Run: aws configure');
        process.exit(1);

    }

}

async function findForwarderArn(): Promise<string | undefined> {

    // 2. Get Lambda ARN
    console.log('Looking for Logfox Forwarder Lambda...');

    const lambdaClient = new LambdaClient({});

    try {

        const lambda = await lambdaClient.send(new GetFunctionCommand({
            FunctionName: FORWARDER_LAMBDA_NAME,
        }));

        console.log(`✓ Found Lambda: ${FORWARDER_LAMBDA_NAME}`);
        return lambda.Configuration?.FunctionArn;

    } catch {

        console.log('⚠ Lambda not found. Will search for subscription filters by name.');
        return undefined;

    }

}

async function findLogfoxFilters(
    logsClient: CloudWatchLogsClient,
    lambdaArn: string | undefined,
): Promise<LogfoxFilter[]> {

    const logfoxFilters: LogfoxFilter[] = [];

    // Get all log groups
    let nextToken: string | undefined;

    do {

        const logGroupsResponse = await logsClient.send(new DescribeLogGroupsCommand({nextToken}));

        for (const logGroup of logGroupsResponse.logGroups || []) {

            if (!logGroup.logGroupName) continue;
            logfoxFilters.push(...await logfoxFiltersIn(logsClient, logGroup.logGroupName, lambdaArn));

        }

        nextToken = logGroupsResponse.nextToken;

    } while (nextToken);

    return logfoxFilters;

}

async function logfoxFiltersIn(
    logsClient: CloudWatchLogsClient,
    logGroupName: string,
    lambdaArn: string | undefined,
): Promise<LogfoxFilter[]> {

    try {

        const filtersResponse = await logsClient.send(new DescribeSubscriptionFiltersCommand({logGroupName}));

        return (filtersResponse.subscriptionFilters || [])
            .filter((filter) => isLogfoxFilter(filter, lambdaArn))
            .map((filter) => ({logGroupName, filterName: filter.filterName!}));

    } catch {

        // Ignore errors for individual log groups
        return [];

    }

}

async function chooseFiltersToRemove(logfoxFilters: LogfoxFilter[]): Promise<LogfoxFilter[]> {

    // 4. Let user select which to remove
    const toRemove = await checkbox({
        message: 'Select subscription filters to remove:',
        choices: logfoxFilters.map((f) => ({
            name: f.logGroupName,
            value: f,
            checked: true,
        })),
        pageSize: 15,
    });

    if (toRemove.length === 0) {

        console.log('No filters selected. Exiting.');
        process.exit(0);

    }

    console.log();

    // 5. Confirm
    const proceed = await confirm({
        message: `Remove ${toRemove.length} subscription filter(s)?`,
        default: true,
    });

    if (!proceed) {

        console.log('Cancelled.');
        process.exit(0);

    }

    return toRemove;

}

async function removeFilters(logsClient: CloudWatchLogsClient, toRemove: LogfoxFilter[]): Promise<void> {

    // 6. Delete selected filters
    console.log('Removing subscription filters...');

    for (const filter of toRemove) {

        try {

            await logsClient.send(new DeleteSubscriptionFilterCommand({
                logGroupName: filter.logGroupName,
                filterName: filter.filterName,
            }));

            console.log(`✓ Removed subscription filter for ${filter.logGroupName}`);

        } catch (error) {

            console.error(`✗ Failed to remove filter for ${filter.logGroupName}:`, error);

        }

    }

}

function isLogfoxFilter(filter: SubscriptionFilter, lambdaArn?: string): boolean {

    // Check if filter name is 'logfox'
    if (filter.filterName === 'logfox') {

        return true;

    }

    // Check if destination is the Logfox Lambda
    if (lambdaArn && filter.destinationArn === lambdaArn) {

        return true;

    }

    // Check if destination contains 'LogfoxForwarder'
    if (filter.destinationArn?.includes('LogfoxForwarder')) {

        return true;

    }

    return false;

}
