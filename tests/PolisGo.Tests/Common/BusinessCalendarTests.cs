using System.Globalization;
using PolisGo.Application.Common;
using PolisGo.Tests.Infrastructure;

namespace PolisGo.Tests.Common;

// The one rule for business dates (ADR-003): the calendar day is the one in
// Baku, UTC+4, whichever side of UTC midnight the instant is on.
public class BusinessCalendarTests
{
    private static DateTimeOffset Utc(string iso) => DateTimeOffset.Parse(iso, CultureInfo.InvariantCulture);

    [Theory]
    [InlineData("2026-11-25T19:59:59Z", 25)] // 23:59:59 in Baku
    [InlineData("2026-11-25T20:00:00Z", 26)] // midnight in Baku
    [InlineData("2026-11-25T21:30:00Z", 26)] // 01:30 in Baku
    [InlineData("2026-11-25T23:59:00Z", 26)] // 03:59 in Baku
    [InlineData("2026-11-26T00:01:00Z", 26)] // 04:01 in Baku
    public void Today_is_the_date_in_Baku(string instant, int day)
    {
        var expected = new DateOnly(2026, 11, day);

        Assert.Equal(expected, BusinessCalendar.Today(new FakeClock(Utc(instant))));
        // A database timestamp (read back without a Kind) counts the same way.
        Assert.Equal(expected, BusinessCalendar.DateOfUtc(
            DateTime.SpecifyKind(Utc(instant).UtcDateTime, DateTimeKind.Unspecified)));
    }

    [Theory]
    [InlineData("2026-11-25T19:59:59Z", "2026-11-18T20:00:00Z")]
    [InlineData("2026-11-25T21:30:00Z", "2026-11-19T20:00:00Z")]
    [InlineData("2026-11-25T23:59:00Z", "2026-11-19T20:00:00Z")]
    [InlineData("2026-11-26T00:01:00Z", "2026-11-19T20:00:00Z")]
    public void A_window_of_days_is_whole_Baku_days_with_today(string now, string start)
    {
        Assert.Equal(Utc(start).UtcDateTime, BusinessCalendar.WindowStartUtc(new FakeClock(Utc(now)), 7));
    }

    // Queries shift by a constant; this fails if the rules of the zone change.
    [Fact]
    public void The_query_offset_matches_the_zone()
    {
        for (var day = new DateTime(2017, 1, 1, 0, 0, 0, DateTimeKind.Utc); day.Year < 2045; day = day.AddDays(1))
        {
            Assert.Equal(TimeSpan.FromHours(BusinessCalendar.UtcOffsetHours), BusinessCalendar.Zone.GetUtcOffset(day));
        }
    }
}
