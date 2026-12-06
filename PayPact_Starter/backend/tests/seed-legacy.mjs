import "dotenv/config";
import bcrypt from "bcryptjs";
import prisma from "../src/lib/prisma.js";

const passwordHash = await bcrypt.hash("paypact-test-password", 4);
const [client, freelancer, otherClient, otherFreelancer] = await Promise.all([
  prisma.user.create({ data: { name: "Client One", email: "client-one@paypact-test.invalid", role: "CLIENT", passwordHash } }),
  prisma.user.create({ data: { name: "Freelancer One", email: "freelancer-one@paypact-test.invalid", role: "FREELANCER", passwordHash } }),
  prisma.user.create({ data: { name: "Client Two", email: "client-two@paypact-test.invalid", role: "CLIENT", passwordHash } }),
  prisma.user.create({ data: { name: "Freelancer Two", email: "freelancer-two@paypact-test.invalid", role: "FREELANCER", passwordHash } })
]);
const project = await prisma.project.create({
  data: {
    title: "Legacy 20K project",
    description: "Existing project with a preserved historical release.",
    budget: 20000,
    deadline: new Date("2031-02-01T00:00:00.000Z"),
    status: "COMPLETED",
    fundingStatus: "FULLY_RELEASED",
    clientId: client.id,
    freelancerId: freelancer.id,
    milestones: {
      create: {
        title: "Previously released phase",
        description: "Historical milestone details.",
        amount: 5000,
        dueDate: new Date("2020-01-09T23:59:00.000Z"),
        status: "APPROVED",
        paymentStatus: "RELEASED"
      }
    }
  },
  include: { milestones: true }
});
const transaction = await prisma.paymentTransaction.create({
  data: {
    type: "RELEASE",
    amount: 5000,
    fee: 250,
    status: "DEMO_RELEASED",
    projectId: project.id,
    milestoneId: project.milestones[0].id,
    userId: client.id
  }
});
console.log(JSON.stringify({
  clientId: client.id,
  freelancerId: freelancer.id,
  otherClientId: otherClient.id,
  otherFreelancerId: otherFreelancer.id,
  projectId: project.id,
  milestoneId: project.milestones[0].id,
  transactionId: transaction.id
}));
await prisma.$disconnect();
