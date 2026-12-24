using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class ProgramService
{
    private const string CreateOperation = "program.create";

    private static string CreateHash(ProgramInput input, bool activate) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { input.Name, input.Workouts, activate })));

    /// The program an identical request already created. Its answer can be lost on the way back, and then
    /// the retry must open that program rather than be told it was already saved.
    private async Task<Guid?> ReplayCreate(Guid? requestId, string requestHash, CancellationToken ct)
    {
        if (requestId is not { } id) return null;
        var receipt = await db.Receipts.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id, ct);
        if (receipt is null) return null;
        Validation.Require(receipt.Operation == CreateOperation && receipt.RequestHash == requestHash && receipt.ResourceId is not null,
            "This change was already saved with different details.", 409);
        Validation.Require(await db.Programs.AnyAsync(program => program.Id == receipt.ResourceId, ct),
            "This program was created and has since been deleted.", 409);
        return receipt.ResourceId;
    }

    private void RecordCreate(Guid? requestId, Guid programId, string requestHash)
    {
        if (requestId is not { } id) return;
        db.Receipts.Add(new MutationReceipt
        {
            Id = id, UserId = db.CurrentUser!.Value, Operation = CreateOperation, ResourceId = programId, RequestHash = requestHash
        });
    }
}
