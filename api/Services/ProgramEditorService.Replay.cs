using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class ProgramEditorService
{
    private const string EditOperation = "program.edit";

    /// What was asked for, without the revision it was asked against: saving moves that on, so a
    /// repeat of the request always names an old one.
    private static string EditHash(ProgramEditInput input) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { input.Name, input.Days })));

    /// Whether this exact edit has been saved before. Its answer can be lost on the way back, and
    /// then the retry must find it saved rather than read as a conflict with itself.
    private async Task<bool> AlreadySaved(Guid programId, ProgramEditInput input, CancellationToken ct)
    {
        if (input.IdempotencyId is not { } id) return false;
        var receipt = await db.Receipts.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id, ct);
        if (receipt is null) return false;
        Validation.Require(receipt.Operation == EditOperation && receipt.ResourceId == programId && receipt.RequestHash == EditHash(input),
            "This change was already saved with different details.", 409);
        return true;
    }

    private void RecordEdit(Guid programId, ProgramEditInput input)
    {
        if (input.IdempotencyId is not { } id) return;
        db.Receipts.Add(new MutationReceipt
        {
            Id = id, UserId = db.CurrentUser!.Value, Operation = EditOperation, ResourceId = programId, RequestHash = EditHash(input)
        });
    }
}
