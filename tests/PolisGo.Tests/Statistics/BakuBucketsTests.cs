using Microsoft.Extensions.Caching.Memory;
using PolisGo.Application.Admin;
using PolisGo.Application.Cabinet;
using PolisGo.Application.Staff;
using PolisGo.Application.Statistics;
using PolisGo.Domain.Enums;
using PolisGo.Tests.Infrastructure;

namespace PolisGo.Tests.Statistics;

// Month buckets and "last N days" figures count Baku days: rows on each side
// of a Baku midnight that is also a month end. On SQLite and on SQL Server,
// because the shift runs in SQL.
[Trait("Category", "SqlServer")]
public class BakuBucketsTests
{
    private static DateTime Utc(int month, int day, int hour, int minute) =>
        new(2026, month, day, hour, minute, 0, DateTimeKind.Utc);

    // 1 November starts in Baku at 20:00 UTC on 31 October.
    private static readonly DateTime LastOctober = Utc(10, 31, 19, 59);
    private static readonly DateTime[] November =
        [Utc(10, 31, 20, 0), Utc(10, 31, 21, 30), Utc(10, 31, 23, 59), Utc(11, 1, 0, 1)];

    [Fact]
    public Task Months_are_Baku_months_on_sqlite() => Months(new FileSqliteDb());

    [SqlServerFact]
    public Task Months_are_Baku_months_on_sql_server() => Months(new SqlServerTestDb());

    private static async Task Months(ITestDatabase database)
    {
        using var _ = database;
        using (var db = database.NewContext())
        {
            var data = new TestData(db);
            var customer = data.Customer();
            var vehicle = data.Vehicle(customer.Id);
            foreach (var at in November.Prepend(LastOctober))
            {
                var policy = data.Policy(customer, vehicle, createdAt: at);
                data.Payment(policy, 10m).PaidAt = at;
                data.Claim(policy, createdAt: at);
            }
            await db.SaveChangesAsync();
        }

        // At 21:30 and 23:59 UTC on 31 October and at 00:01 UTC on 1 November
        // it is 1 November in Baku, so November is the current month.
        foreach (var now in November[1..])
        {
            var clock = new FakeClock(new DateTimeOffset(now));
            using var cache = new MemoryCache(new MemoryCacheOptions());
            using var db = database.NewContext();

            var dashboard = await new AdminDashboardService(db, cache, clock).GetAsync(null, null);
            Assert.Equal(new DateOnly(2026, 11, 1), dashboard.To);
            Assert.Equal(
                new[] { (10, 1, 10m, 1), (11, 4, 40m, 4) },
                dashboard.Monthly.TakeLast(2).Select(m => (m.Month, m.PoliciesIssued, m.PremiumWritten, m.ClaimsFiled)));
            Assert.Equal(5, dashboard.Totals.PoliciesIssued);

            var stats = await new AdminStatsService(db, cache, clock).GetAsync();
            Assert.Equal(
                new[] { (10, 1, 1), (11, 4, 4) },
                stats.Monthly.TakeLast(2).Select(m => (m.Month, m.NewPolicies, m.NewClaims)));
        }

        // Just before Baku midnight October is still the current month.
        using (var db = database.NewContext())
        using (var cache = new MemoryCache(new MemoryCacheOptions()))
        {
            var clock = new FakeClock(new DateTimeOffset(LastOctober));
            var before = await new AdminDashboardService(db, cache, clock).GetAsync(null, null);
            Assert.Equal((10, 1), (before.Monthly[^1].Month, before.Monthly[^1].PoliciesIssued));
            var stats = await new AdminStatsService(db, cache, clock).GetAsync();
            Assert.Equal((10, 1), (stats.Monthly[^1].Month, stats.Monthly[^1].NewPolicies));
        }

        // A range of one Baku day: nothing from October, nothing lost.
        using (var db = database.NewContext())
        using (var cache = new MemoryCache(new MemoryCacheOptions()))
        {
            var range = await new AdminDashboardService(db, cache, new FakeClock(new DateTimeOffset(Utc(11, 2, 12, 0))))
                .GetAsync(new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 1));
            Assert.Equal(new[] { (11, 4) }, range.Monthly.Select(m => (m.Month, m.PoliciesIssued)));
        }
    }

    [Theory]
    [InlineData(10, 30, 19, 59, true)] // still 30 October in Baku: 1 October is day 30 of 30
    [InlineData(10, 30, 21, 30, false)] // 31 October in Baku: 1 October has left the window
    [InlineData(10, 30, 23, 59, false)]
    [InlineData(10, 31, 0, 1, false)]
    public async Task Last_30_days_are_Baku_days(int month, int day, int hour, int minute, bool counted)
    {
        using var database = new FileSqliteDb();
        using var db = database.NewContext();
        var data = new TestData(db);
        var agent = data.User(UserRole.Agent);
        var adjuster = data.User(UserRole.Adjuster);
        var admin = data.User();
        var customer = data.Customer();
        // 12:00 UTC on 1 October is 16:00 that day in Baku.
        var at = Utc(10, 1, 12, 0);
        var policy = data.Policy(customer, data.Vehicle(customer.Id), createdAt: at, agentId: agent.Id);
        data.Payment(policy, 75m).PaidAt = at;
        data.Claim(policy, ClaimStatus.Rejected, createdAt: at.AddHours(-1),
            history: (ClaimStatus.Rejected, at, adjuster.Id));
        await db.SaveChangesAsync();

        var overview = await new StaffOverviewService(
            db,
            new FakeCurrentUser { UserId = admin.Id, Role = UserRole.Admin },
            new FakeClock(new DateTimeOffset(Utc(month, day, hour, minute)))).GetAsync();

        Assert.Equal(counted ? 1 : 0, overview.Claims!.DecidedLast30Days);
        Assert.Equal(counted ? 75m : 0m, overview.Sales!.PremiumLast30Days);
    }

    // Paid in 12 months, claim updates in 90 days and days left to renewal.
    [Theory]
    [InlineData(19, 59, 1, true)] // 25 November in Baku
    [InlineData(21, 30, 0, false)] // 26 November
    [InlineData(23, 59, 0, false)]
    [InlineData(24, 1, 0, false)]
    public async Task The_client_overview_counts_Baku_days(int hour, int minute, int daysLeft, bool counted)
    {
        var now = Utc(11, 25, 0, 0).AddHours(hour).AddMinutes(minute);
        using var database = new FileSqliteDb();
        using var db = database.NewContext();
        var data = new TestData(db);
        var user = data.User(UserRole.Client);
        var staff = data.User(UserRole.Adjuster);
        var customer = data.Customer(userId: user.Id);
        // Cover ends on 26 November 2026; paid on 25 November 2025 in Baku.
        var policy = data.Policy(customer, data.Vehicle(customer.Id), startDate: new DateTime(2025, 11, 27));
        data.Payment(policy, 100m).PaidAt = new DateTime(2025, 11, 25, 19, 0, 0, DateTimeKind.Utc);
        // The 90th Baku day back from 25 November is 28 August.
        data.Claim(policy, ClaimStatus.UnderReview, createdAt: Utc(8, 27, 8, 0),
            history: (ClaimStatus.UnderReview, Utc(8, 28, 8, 0), staff.Id));
        await db.SaveChangesAsync();

        var overview = await new CabinetService(
            db,
            new FakeCurrentUser { UserId = user.Id, Role = UserRole.Client, CustomerId = customer.Id },
            new FakeClock(new DateTimeOffset(now))).GetOverviewAsync();

        Assert.Equal(daysLeft, overview.NextRenewal!.DaysLeft);
        Assert.Equal(counted ? 100m : 0m, overview.PaidLast12Months);
        Assert.Equal(counted ? 1 : 0, overview.UnreadClaimUpdates);
    }
}
