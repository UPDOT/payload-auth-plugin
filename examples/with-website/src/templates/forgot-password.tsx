import { getClientSideURL } from '@/utilities/getURL'
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  render,
  Section,
  Text,
} from '@react-email/components'

type Props = { verificationCode: string }

export const ForgotPasswordTemplate = ({ verificationCode }: Props) => (
  <Html>
    <Head />
    <Body style={main}>
      <Preview>Verify your account to restore your password</Preview>
      <Container style={container}>
        <Heading style={heading}>Your verification link</Heading>
        <Section style={buttonContainer}>
          <Button
            style={button}
            href={`${getClientSideURL()}/auth/restore-password#code=${verificationCode}`}
          >
            Verify
          </Button>
        </Section>
        <Text style={paragraph}>
          This link is valid for 15 minutes and can only be used once. If it does not work, request
          a new one.
        </Text>
      </Container>
    </Body>
  </Html>
)

const main = {
  backgroundColor: '#ffffff',
  fontFamily:
    '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen-Sans,Ubuntu,Cantarell,"Helvetica Neue",sans-serif',
}

const container = {
  margin: '0 auto',
  padding: '20px 0 48px',
  maxWidth: '560px',
}

const heading = {
  fontSize: '24px',
  letterSpacing: '-0.5px',
  lineHeight: '1.3',
  fontWeight: '400',
  color: '#484848',
  padding: '17px 0 0',
}

const paragraph = {
  margin: '0 0 15px',
  fontSize: '15px',
  lineHeight: '1.4',
  color: '#3c4149',
}

const buttonContainer = {
  padding: '27px 0 27px',
}

const button = {
  backgroundColor: '#0751CF',
  borderRadius: '0px',
  fontWeight: '600',
  color: '#fff',
  fontSize: '15px',
  textDecoration: 'none',
  textAlign: 'center' as const,
  display: 'block',
  padding: '11px 23px',
}

export const renderForgotPasswordTemplate = async (props: Props) =>
  await render(<ForgotPasswordTemplate {...props} />)
