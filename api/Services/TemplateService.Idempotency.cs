using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class TemplateService
{
    private const string TemplateCreateOperation = "template.create";

    private static string TemplateCreateHash(TemplateInput input, Guid? programId, int week, int position) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { input, programId, week, position })));

    private async Task<Guid?> ReplayTemplateCreate(Guid mutationId, string requestHash, CancellationToken ct)
    {
        Validation.Require(mutationId != Guid.Empty, "The mutation identity is invalid.");
        var receipt = await db.Receipts.AsNoTracking().SingleOrDefaultAsync(row => row.Id == mutationId, ct);
        if (receipt is null) return null;
        Validation.Require(receipt.Operation == TemplateCreateOperation && receipt.ResourceId.HasValue &&
            receipt.RequestHash == requestHash, "This change was already saved with different details.", 409);
        return receipt.ResourceId;
    }

    private void RecordTemplateCreate(Guid mutationId, Guid templateId, string requestHash) =>
        db.Receipts.Add(new MutationReceipt
        {
            Id = mutationId, UserId = db.CurrentUser!.Value, Operation = TemplateCreateOperation,
            ResourceId = templateId, RequestHash = requestHash
        });
}
