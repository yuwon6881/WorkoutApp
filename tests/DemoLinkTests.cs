using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A demonstration link is a place the app will later offer to send someone, so everything here is
/// about what the server is willing to accept.
public sealed class DemoLinkTests
{
    [Fact]
    public void An_http_video_link_is_upgraded_and_a_foreign_host_is_refused()
    {
        Assert.Equal("https://youtu.be/qTSTOVVr8rU", DemoLinks.Video("http://youtu.be/qTSTOVVr8rU"));
        Assert.Equal("https://www.youtube.com/watch?v=bEv6CCg2BC8",
            DemoLinks.Video("https://www.youtube.com/watch?v=bEv6CCg2BC8"));
        Assert.Null(DemoLinks.Video("https://vimeo.com/123"));
        Assert.Null(DemoLinks.Video(null));
    }

    [Fact]
    public void Known_exercise_reference_hosts_are_accepted_without_opening_arbitrary_sites()
    {
        Assert.Equal("https://exrx.net/WeightExercises/Quadriceps/BBSquat",
            DemoLinks.Video("https://exrx.net/WeightExercises/Quadriceps/BBSquat"));
        Assert.Equal("https://www.roguefitness.com/learn/back-squat",
            DemoLinks.Video("https://www.roguefitness.com/learn/back-squat"));
        Assert.Null(DemoLinks.Video("https://shop.example.com/back-squat"));
    }
}
