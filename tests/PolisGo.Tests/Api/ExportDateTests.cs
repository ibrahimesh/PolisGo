using System.Globalization;
using PolisGo.Domain.Enums;
using PolisGo.Tests.Infrastructure;

namespace PolisGo.Tests.Api;

// An export is named after the Baku day it was made on, as the SPA names it.
public class ExportDateTests
{
    [Theory]
    [InlineData("2026-11-25T19:59:00Z", "2026-11-25")]
    [InlineData("2026-11-25T21:30:00Z", "2026-11-26")]
    [InlineData("2026-11-25T23:59:00Z", "2026-11-26")]
    [InlineData("2026-11-26T00:01:00Z", "2026-11-26")]
    public async Task Export_files_carry_the_Baku_date(string now, string date)
    {
        using var factory = new ApiFactory
        {
            Clock = new FakeClock(DateTimeOffset.Parse(now, CultureInfo.InvariantCulture))
        };
        var admin = factory.ClientAs(UserRole.Admin);

        foreach (var list in new[] { "claims", "policies" })
        {
            var response = await admin.GetAsync($"/api/{list}/export");
            Assert.Equal($"{list}-{date}.csv", response.Content.Headers.ContentDisposition?.FileName);
        }
    }
}
